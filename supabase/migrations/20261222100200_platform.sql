-- Zémi : branchements propres à Supabase (photos, temps réel, tâches planifiées).

-- ---------------------------------------------------------------- Photos des colis

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('parcel-photos', 'parcel-photos', false, 3145728, array['image/jpeg'])
on conflict (id) do nothing;

create policy zemi_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'parcel-photos' and split_part(name, '/', 1) = (select auth.uid())::text);
create policy zemi_photos_select on storage.objects for select to authenticated
  using (bucket_id = 'parcel-photos'
         and (split_part(name, '/', 1) = (select auth.uid())::text or private.can_see_photo(name)));

-- ---------------------------------------------------------------- Temps réel

alter publication supabase_realtime add table public.messages, public.bookings;

-- ---------------------------------------------------------------- Réveil du serveur

create extension if not exists pg_net;
create extension if not exists pg_cron;

-- Appelle la fonction « worker », qui fait les virements, remboursements et notifications.
-- L'adresse et le mot de passe sont rangés dans Vault (voir README, étape 4).
create function private.wake_worker() returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'zemi_worker_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'zemi_worker_secret';
  if v_url is null or v_secret is null then return; end if;
  perform net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-worker-secret', v_secret),
    timeout_milliseconds := 60000
  );
exception when others then
  -- Un appel raté ne doit jamais bloquer une livraison : la tâche de chaque minute reprendra.
  raise warning 'zemi: réveil du worker impossible (%)', sqlerrm;
end $$;

create function private.on_job_added() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from added) then perform private.wake_worker(); end if;
  return null;
end $$;

create trigger wake_worker after insert on public.money_jobs
  referencing new table as added for each statement execute function private.on_job_added();
create trigger wake_worker after insert on public.notifications
  referencing new table as added for each statement execute function private.on_job_added();

create function private.every_minute() returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.expire_holds();
  if exists (select 1 from public.money_jobs where status in ('pending', 'waiting') and run_after <= now())
     or exists (select 1 from public.notifications where sent_at is null and attempts < 5 and run_after <= now())
     or exists (select 1 from private.photo_trash) then
    perform private.wake_worker();
  end if;
end $$;

select cron.schedule('zemi-every-minute', '* * * * *', 'select private.every_minute()');
select cron.schedule('zemi-hourly', '7 * * * *', 'select private.hourly()');
select cron.schedule('zemi-daily', '0 8 * * *', 'select private.daily()'); -- 9 h ou 10 h à Paris
