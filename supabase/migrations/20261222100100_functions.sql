-- Zémi : toutes les actions possibles, côté application puis côté serveur.
--
-- Les erreurs sont des codes courts (« not_enough_kg »…), traduits par src/lib/errors.ts.
-- Ordre des verrous : toujours le voyage, puis le colis. Sinon deux actions simultanées
-- pourraient se bloquer mutuellement.

-- ================================================================ Aides internes

create function private.require_account() returns uuid
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_suspended boolean;
begin
  if v_me is null then raise exception 'auth_required'; end if;
  select suspended into v_suspended from public.accounts where user_id = v_me;
  if not found then raise exception 'profile_required'; end if;
  if v_suspended then raise exception 'account_suspended'; end if;
  return v_me;
end $$;

create function private.require_admin() returns uuid
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_admin() then raise exception 'forbidden'; end if;
  return auth.uid();
end $$;

create function private.service_fee(p_base_cents int) returns int
language sql stable security definer set search_path = ''
as $$
  select greatest(fee_min_cents, round(p_base_cents * fee_bps / 10000.0)::int) from public.settings
$$;

-- gen_random_uuid() s'appuie sur le générateur sûr de Postgres, contrairement à random().
create function private.new_code() returns text
language sql volatile set search_path = ''
as $$
  select lpad((('x' || substr(md5(gen_random_uuid()::text), 1, 8))::bit(32)::bigint % 10000)::text, 4, '0')
$$;

create function private.log_event(p_booking uuid, p_kind text, p_actor uuid, p_note text default null)
returns void
language sql security definer set search_path = ''
as $$ insert into public.booking_events (booking_id, kind, actor_id, note) values (p_booking, p_kind, p_actor, p_note) $$;

create function private.notify(p_user uuid, p_title text, p_body text, p_url text) returns void
language sql security definer set search_path = ''
as $$
  insert into public.notifications (user_id, title, body, url)
  select p_user, p_title, left(p_body, 180), p_url
  where exists (select 1 from public.push_tokens where user_id = p_user)
$$;

create function private.notify_admins(p_title text, p_body text) returns void
language sql security definer set search_path = ''
as $$ select private.notify(user_id, p_title, p_body, '/admin') from private.admins $$;

create function private.lock_booking(p_booking uuid) returns public.bookings
language plpgsql security definer set search_path = ''
as $$
declare
  v_trip uuid;
  v public.bookings;
begin
  select trip_id into v_trip from public.bookings where id = p_booking;
  if not found then raise exception 'booking_not_found'; end if;
  perform 1 from public.trips where id = v_trip for update;
  select * into v from public.bookings where id = p_booking for update;
  return v;
end $$;

create function private.queue_money(p_booking uuid, p_kind public.money_kind, p_amount int) returns void
language sql security definer set search_path = ''
as $$ insert into public.money_jobs (booking_id, kind, amount_cents) values (p_booking, p_kind, p_amount) $$;

-- Annule un colis déjà verrouillé : kilos rendus et remboursement programmé s'il était payé.
create function private.close_booking(b public.bookings, p_actor uuid, p_reason text, p_refund_cents int)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.bookings
     set status = 'cancelled', cancel_reason = p_reason, closed_at = now(),
         refund_cents = case when b.paid_at is not null then p_refund_cents end
   where id = b.id;
  if b.status in ('pending_payment', 'paid') then
    update public.trips set kg_left = kg_left + b.kg where id = b.trip_id;
  end if;
  if b.paid_at is not null and p_refund_cents > 0 then
    perform private.queue_money(b.id, 'refund', p_refund_cents);
  end if;
  perform private.log_event(b.id, 'cancelled', p_actor, p_reason);
end $$;

-- Rend les kilos des réservations non payées à temps. Un paiement déjà ouvert a 5 minutes de plus.
create function private.expire_holds(p_trip uuid default null) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  b public.bookings;
  v_count int := 0;
begin
  for v_id in
    select id from public.bookings
     where status = 'pending_payment' and hold_expires_at < now() and (p_trip is null or trip_id = p_trip)
     order by trip_id, id
  loop
    b := private.lock_booking(v_id);
    if b.status = 'pending_payment'
       and b.hold_expires_at < now() - (case when b.payment_intent_id is null then interval '0' else interval '5 minutes' end)
    then
      update public.bookings set status = 'expired', closed_at = now() where id = b.id;
      update public.trips set kg_left = kg_left + b.kg where id = b.trip_id;
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end $$;

-- ================================================================ Mon compte

create function public.me() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', p.id, 'first_name', a.first_name, 'last_name', a.last_name, 'phone', a.phone,
    'display_name', p.display_name, 'identity_status', p.identity_status,
    'payouts_enabled', a.payouts_enabled, 'payouts_started', a.stripe_account_id is not null,
    'suspended', a.suspended, 'is_admin', private.is_admin(),
    'rating', p.rating, 'rating_count', p.rating_count, 'deliveries', p.deliveries
  )
  from public.profiles p join public.accounts a on a.user_id = p.id
  where p.id = auth.uid()
$$;

create function public.save_profile(p_first text, p_last text, p_phone text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_first text := btrim(regexp_replace(coalesce(p_first, ''), '\s+', ' ', 'g'));
  v_last text := btrim(regexp_replace(coalesce(p_last, ''), '\s+', ' ', 'g'));
  v_verified boolean;
begin
  if v_me is null then raise exception 'auth_required'; end if;
  if char_length(v_first) not between 1 and 60 or char_length(v_last) not between 1 and 60 then
    raise exception 'name_invalid';
  end if;
  if p_phone is null or p_phone !~ '^\+[1-9][0-9]{7,14}$' then raise exception 'phone_invalid'; end if;

  -- Une fois l'identité vérifiée, le nom vient de la pièce d'identité et ne change plus.
  select identity_status = 'verified' into v_verified from public.profiles where id = v_me;
  if coalesce(v_verified, false) then
    update public.accounts set phone = p_phone where user_id = v_me;
    return;
  end if;

  insert into public.profiles (id, display_name)
  values (v_me, initcap(v_first) || ' ' || upper(left(v_last, 1)) || '.')
  on conflict (id) do update set display_name = excluded.display_name;
  insert into public.accounts (user_id, first_name, last_name, phone)
  values (v_me, v_first, v_last, p_phone)
  on conflict (user_id) do update
    set first_name = excluded.first_name, last_name = excluded.last_name, phone = excluded.phone;
end $$;

create function public.save_push_token(p_token text) returns void
language plpgsql security definer set search_path = ''
as $$
declare v_me uuid := private.require_account();
begin
  if p_token !~ '^Expo(nent)?PushToken\[[^\]]+\]$' then raise exception 'token_invalid'; end if;
  insert into public.push_tokens (token, user_id) values (p_token, v_me)
  on conflict (token) do update set user_id = excluded.user_id, updated_at = now();
end $$;

create function public.drop_push_token(p_token text) returns void
language sql security definer set search_path = ''
as $$ delete from public.push_tokens where token = p_token and user_id = auth.uid() $$;

-- ================================================================ Voyages

create function public.publish_trip(
  p_route text, p_date date, p_kg int, p_price_cents int, p_pickup text, p_dropoff text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := private.require_account();
  v_route public.routes;
  v_id uuid;
begin
  if (select identity_status from public.profiles where id = v_me) <> 'verified' then
    raise exception 'identity_required';
  end if;
  select * into v_route from public.routes where id = p_route and active;
  if not found then raise exception 'route_unavailable'; end if;
  if p_date is null or p_date < private.today()
     or p_date > private.today() + (select max_days_ahead from public.settings) then
    raise exception 'date_invalid';
  end if;
  if p_kg is null or p_kg not between 1 and 46 then raise exception 'kg_invalid'; end if;
  if p_price_cents is null or p_price_cents not between 100 and v_route.max_price_cents then
    raise exception 'price_invalid';
  end if;
  if char_length(btrim(coalesce(p_pickup, ''))) not between 3 and 120
     or char_length(btrim(coalesce(p_dropoff, ''))) not between 3 and 120 then
    raise exception 'place_invalid';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('trips:' || v_me::text, 0));
  if (select count(*) from public.trips
       where traveler_id = v_me and status = 'open' and departure_date >= private.today()) >= 5 then
    raise exception 'too_many_trips';
  end if;

  insert into public.trips (traveler_id, route_id, departure_date, kg_total, kg_left, price_cents, pickup_place, dropoff_place)
  values (v_me, p_route, p_date, p_kg, p_kg, p_price_cents, btrim(p_pickup), btrim(p_dropoff))
  returning id into v_id;
  return v_id;
end $$;

-- Ne plus recevoir de demandes. Les colis déjà réservés restent.
create function public.close_trip(p_trip uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare v_me uuid := private.require_account();
begin
  update public.trips set status = 'closed' where id = p_trip and traveler_id = v_me and status = 'open';
  if not found then raise exception 'trip_unavailable'; end if;
end $$;

-- Le voyage n'a plus lieu : tous les expéditeurs sont remboursés en totalité.
create function public.cancel_trip(p_trip uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := private.require_account();
  v_id uuid;
  b public.bookings;
begin
  perform 1 from public.trips where id = p_trip and traveler_id = v_me and status <> 'cancelled' for update;
  if not found then raise exception 'trip_unavailable'; end if;
  if exists (select 1 from public.bookings where trip_id = p_trip
              and status in ('handed_over', 'in_transit', 'arrived', 'delivered', 'disputed')) then
    raise exception 'trip_in_progress';
  end if;
  for v_id in select id from public.bookings
               where trip_id = p_trip and status in ('pending_payment', 'paid') order by id
  loop
    b := private.lock_booking(v_id);
    perform private.close_booking(b, v_me, 'trip_cancelled', b.total_cents);
    perform private.notify(b.sender_id, 'Voyage annulé',
      case when b.paid_at is null then 'Le voyageur a annulé son voyage.'
           else 'Le voyageur a annulé son voyage. Vous êtes remboursé en totalité.' end,
      '/parcel/' || b.id);
  end loop;
  update public.trips set status = 'cancelled' where id = p_trip;
end $$;

-- « Vol parti » et « Arrivé » s'appliquent d'un coup à tous les colis confiés pour ce voyage.
create function public.advance_trip(p_trip uuid, p_to public.booking_status) returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := private.require_account();
  v_trip public.trips;
  v_from public.booking_status;
  v_city text;
  v_booking record;
  v_count int := 0;
begin
  select * into v_trip from public.trips where id = p_trip and traveler_id = v_me for update;
  if not found then raise exception 'trip_unavailable'; end if;
  if p_to = 'in_transit' then
    if private.today() < v_trip.departure_date then raise exception 'too_early'; end if;
    v_from := 'handed_over';
  elsif p_to = 'arrived' then
    v_from := 'in_transit';
  else
    raise exception 'step_invalid';
  end if;
  select destination into v_city from public.routes where id = v_trip.route_id;

  for v_booking in
    update public.bookings set status = p_to where trip_id = p_trip and status = v_from returning id, sender_id
  loop
    v_count := v_count + 1;
    perform private.log_event(v_booking.id, p_to::text, v_me);
    perform private.notify(v_booking.sender_id,
      case p_to when 'in_transit' then 'Vol parti' else 'Arrivé à ' || v_city end,
      case p_to when 'in_transit' then 'Votre colis est en route.'
                else 'Donnez le code de livraison une fois le colis vérifié.' end,
      '/parcel/' || v_booking.id);
  end loop;
  if v_count = 0 then raise exception 'step_invalid'; end if;
  if p_to = 'in_transit' and v_trip.status = 'open' then
    update public.trips set status = 'closed' where id = p_trip;
  end if;
  return v_count;
end $$;

-- ================================================================ Colis

create function public.create_booking(
  p_trip uuid, p_kg int, p_contents text[], p_details text, p_photos text[],
  p_recipient_name text, p_recipient_phone text, p_declared boolean, p_expected_total_cents int
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := private.require_account();
  v_trip public.trips;
  v_base int;
  v_fee int;
  v_id uuid;
begin
  if p_declared is not true then raise exception 'declaration_required'; end if;
  if coalesce(cardinality(p_contents), 0) not between 1 and 5
     or not p_contents <@ array['vetements', 'chaussures', 'cosmetiques', 'documents', 'electronique'] then
    raise exception 'contents_invalid';
  end if;
  if char_length(coalesce(p_details, '')) > 300 then raise exception 'contents_invalid'; end if;
  if char_length(btrim(coalesce(p_recipient_name, ''))) not between 2 and 80 then raise exception 'name_invalid'; end if;
  if p_recipient_phone is null or p_recipient_phone !~ '^\+[1-9][0-9]{7,14}$' then raise exception 'phone_invalid'; end if;
  -- Les photos doivent exister et avoir été déposées par l'expéditeur lui-même.
  if coalesce(cardinality(p_photos), 0) not between 1 and 4
     or (select count(distinct o.name) from storage.objects o
          where o.bucket_id = 'parcel-photos' and o.name = any (p_photos)
            and split_part(o.name, '/', 1) = v_me::text) <> cardinality(p_photos) then
    raise exception 'photo_required';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('holds:' || v_me::text, 0));
  perform private.expire_holds(p_trip);
  select * into v_trip from public.trips where id = p_trip for update;
  if not found or v_trip.status <> 'open' or v_trip.departure_date < private.today()
     or private.blocked_between(v_trip.traveler_id, v_me) then
    raise exception 'trip_unavailable';
  end if;
  if v_trip.traveler_id = v_me then raise exception 'own_trip'; end if;
  if p_kg is null or p_kg < 1 then raise exception 'kg_invalid'; end if;
  if p_kg > v_trip.kg_left then raise exception 'not_enough_kg'; end if;
  -- Empêche de bloquer les kilos de tout le monde sans jamais payer.
  if (select count(*) from public.bookings where sender_id = v_me and status = 'pending_payment') >= 3 then
    raise exception 'too_many_holds';
  end if;

  v_base := p_kg * v_trip.price_cents;
  v_fee := private.service_fee(v_base);
  if p_expected_total_cents is distinct from v_base + v_fee then raise exception 'price_changed'; end if;

  insert into public.bookings (
    trip_id, sender_id, traveler_id, kg, price_cents, base_cents, fee_cents, total_cents, contents, details,
    photo_paths, recipient_name, recipient_phone, hold_expires_at
  ) values (
    p_trip, v_me, v_trip.traveler_id, p_kg, v_trip.price_cents, v_base, v_fee, v_base + v_fee, p_contents,
    nullif(btrim(coalesce(p_details, '')), ''), p_photos, btrim(p_recipient_name), p_recipient_phone,
    now() + make_interval(mins => (select hold_minutes from public.settings))
  ) returning id into v_id;
  update public.trips set kg_left = kg_left - p_kg where id = p_trip;
  insert into public.booking_codes (booking_id, code) values (v_id, private.new_code());
  perform private.log_event(v_id, 'created', v_me);
  return v_id;
end $$;

-- Avant la remise du colis seulement. Ensuite, il faut ouvrir un litige.
create function public.cancel_booking(p_booking uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := private.require_account();
  b public.bookings := private.lock_booking(p_booking);
  v_refund int;
begin
  if v_me = b.sender_id then
    if b.status not in ('pending_payment', 'paid') then raise exception 'step_invalid'; end if;
    v_refund := case when (select keep_fee_on_sender_cancel from public.settings) then b.base_cents else b.total_cents end;
    perform private.close_booking(b, v_me, 'sender', v_refund);
    if b.paid_at is not null then
      perform private.notify(b.traveler_id, 'Réservation annulée',
        b.kg || ' kg sont de nouveau disponibles sur votre voyage.', '/trip/' || b.trip_id);
    end if;
  elsif v_me = b.traveler_id and b.paid_at is not null then
    if b.status <> 'paid' then raise exception 'step_invalid'; end if;
    perform private.close_booking(b, v_me, 'traveler', b.total_cents);
    if btrim(coalesce(p_reason, '')) <> '' then
      perform private.log_event(b.id, 'refused', v_me, left(btrim(p_reason), 300));
    end if;
    perform private.notify(b.sender_id, 'Colis refusé',
      'Le voyageur ne prend pas ce colis. Vous êtes remboursé en totalité.', '/parcel/' || b.id);
  else
    raise exception 'booking_not_found';
  end if;
end $$;

-- Le voyageur a ouvert et contrôlé le colis, il en devient responsable.
create function public.accept_parcel(p_booking uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := private.require_account();
  b public.bookings := private.lock_booking(p_booking);
begin
  if b.traveler_id <> v_me or b.paid_at is null then raise exception 'booking_not_found'; end if;
  if b.status = 'handed_over' then return; end if;
  if b.status <> 'paid' then raise exception 'step_invalid'; end if;
  update public.bookings set status = 'handed_over' where id = b.id;
  perform private.log_event(b.id, 'handed_over', v_me);
  perform private.notify(b.sender_id, 'Colis confié au voyageur',
    'Le contenu a été contrôlé. Prochaine étape : le départ.', '/parcel/' || b.id);
end $$;

-- Renvoie {ok, attempts_left}. Ne lève pas d'erreur sur un mauvais code : une erreur
-- annulerait la transaction, donc le comptage des essais, et le code serait devinable.
create function public.confirm_delivery(p_booking uuid, p_code text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := private.require_account();
  b public.bookings := private.lock_booking(p_booking);
  v_max constant int := 5;
begin
  if b.traveler_id <> v_me or b.paid_at is null then raise exception 'booking_not_found'; end if;
  if b.status = 'delivered' then return jsonb_build_object('ok', true, 'attempts_left', 0); end if;
  if b.status not in ('in_transit', 'arrived') then raise exception 'step_invalid'; end if;
  if b.code_attempts >= v_max then return jsonb_build_object('ok', false, 'attempts_left', 0); end if;

  if not exists (select 1 from public.booking_codes where booking_id = b.id and code = p_code) then
    update public.bookings set code_attempts = code_attempts + 1 where id = b.id;
    if b.code_attempts + 1 = v_max then
      perform private.log_event(b.id, 'code_locked', v_me);
      perform private.notify(b.sender_id, 'Code bloqué',
        'Trop d''essais incorrects. Créez un nouveau code pour votre destinataire.', '/parcel/' || b.id);
    end if;
    return jsonb_build_object('ok', false, 'attempts_left', v_max - b.code_attempts - 1);
  end if;

  update public.bookings set status = 'delivered', closed_at = now() where id = b.id;
  update public.profiles set deliveries = deliveries + 1 where id = b.traveler_id;
  perform private.queue_money(b.id, 'transfer', b.base_cents);
  perform private.log_event(b.id, 'delivered', v_me);
  perform private.notify(b.sender_id, 'Colis remis', 'Votre colis est arrivé à destination. Notez le voyageur.',
    '/parcel/' || b.id);
  return jsonb_build_object('ok', true, 'attempts_left', 0);
end $$;

create function public.renew_code(p_booking uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := private.require_account();
  b public.bookings := private.lock_booking(p_booking);
begin
  if b.sender_id <> v_me then raise exception 'booking_not_found'; end if;
  if b.status not in ('paid', 'handed_over', 'in_transit', 'arrived') then raise exception 'step_invalid'; end if;
  update public.booking_codes set code = private.new_code() where booking_id = b.id;
  update public.bookings set code_attempts = 0 where id = b.id;
  perform private.log_event(b.id, 'code_renewed', v_me);
end $$;

create function public.rate_booking(p_booking uuid, p_stars int, p_comment text default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := private.require_account();
  b public.bookings := private.lock_booking(p_booking);
begin
  if b.sender_id <> v_me then raise exception 'booking_not_found'; end if;
  if b.status <> 'delivered' then raise exception 'step_invalid'; end if;
  if p_stars is null or p_stars not between 1 and 5 then raise exception 'stars_invalid'; end if;
  insert into public.reviews (booking_id, author_id, target_id, stars, comment)
  values (b.id, v_me, b.traveler_id, p_stars, nullif(left(btrim(coalesce(p_comment, '')), 500), ''))
  on conflict (booking_id) do nothing;
  if not found then raise exception 'already_rated'; end if;
  update public.profiles set rating_sum = rating_sum + p_stars, rating_count = rating_count + 1 where id = b.traveler_id;
end $$;

-- ================================================================ Litiges et sécurité

create function public.open_dispute(p_booking uuid, p_reason text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := private.require_account();
  b public.bookings := private.lock_booking(p_booking);
begin
  if v_me not in (b.sender_id, b.traveler_id) or b.paid_at is null then raise exception 'booking_not_found'; end if;
  -- « paid » compris : un voyageur peut avoir pris le colis sans le confirmer dans l'application.
  if b.status not in ('paid', 'handed_over', 'in_transit', 'arrived') then raise exception 'step_invalid'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required'; end if;
  update public.bookings set status = 'disputed', disputed_from = b.status where id = b.id;
  perform private.log_event(b.id, 'disputed', v_me, left(btrim(p_reason), 1000));
  perform private.notify(case when v_me = b.sender_id then b.traveler_id else b.sender_id end,
    'Problème signalé', 'Le paiement est bloqué le temps que notre équipe regarde.', '/parcel/' || b.id);
  perform private.notify_admins('Nouveau litige', left(btrim(p_reason), 120));
end $$;

create function public.report_user(
  p_target uuid, p_reason text, p_details text default null, p_booking uuid default null, p_conversation uuid default null
) returns void
language plpgsql security definer set search_path = ''
as $$
declare v_me uuid := private.require_account();
begin
  if p_target is null or p_target = v_me
     or not exists (select 1 from public.profiles where id = p_target and private.can_see_profile(p_target)) then
    raise exception 'target_invalid';
  end if;
  if p_booking is not null and not private.can_see_booking(p_booking) then raise exception 'booking_not_found'; end if;
  if p_conversation is not null and not private.in_conversation(p_conversation) then raise exception 'target_invalid'; end if;
  if p_reason is null
     or p_reason not in ('contenu_interdit', 'arnaque', 'comportement', 'paiement_hors_app', 'autre') then
    raise exception 'reason_required';
  end if;
  if (select count(*) from public.reports where reporter_id = v_me and created_at > now() - interval '1 day') >= 10 then
    raise exception 'too_many_requests';
  end if;
  insert into public.reports (reporter_id, target_id, booking_id, conversation_id, reason, details)
  values (v_me, p_target, p_booking, p_conversation, p_reason, nullif(left(btrim(coalesce(p_details, '')), 1000), ''));
  perform private.notify_admins('Nouveau signalement', p_reason);
end $$;

create function public.block_user(p_target uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare v_me uuid := private.require_account();
begin
  if p_target = v_me or not exists (select 1 from public.profiles where id = p_target) then
    raise exception 'target_invalid';
  end if;
  insert into public.blocks (blocker_id, blocked_id) values (v_me, p_target) on conflict do nothing;
end $$;

create function public.unblock_user(p_target uuid) returns void
language sql security definer set search_path = ''
as $$ delete from public.blocks where blocker_id = auth.uid() and blocked_id = p_target $$;

create function public.my_blocks() returns table (id uuid, display_name text)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.display_name from public.blocks b join public.profiles p on p.id = b.blocked_id
  where b.blocker_id = auth.uid() order by b.created_at desc
$$;

-- ================================================================ Messages

-- L'expéditeur écrit au voyageur ; le voyageur n'écrit qu'à une personne qui a réservé.
create function public.open_conversation(p_trip uuid, p_sender uuid default null) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := private.require_account();
  v_trip public.trips;
  v_sender uuid;
  v_id uuid;
begin
  select * into v_trip from public.trips where id = p_trip;
  if not found then raise exception 'trip_unavailable'; end if;
  if v_trip.traveler_id = v_me then
    v_sender := p_sender;
    if v_sender is null or not exists (select 1 from public.bookings
         where trip_id = p_trip and sender_id = v_sender and paid_at is not null) then
      raise exception 'own_trip';
    end if;
  else
    v_sender := v_me;
    if not private.follows_trip(p_trip)
       and (v_trip.status <> 'open' or v_trip.departure_date < private.today()) then
      raise exception 'trip_unavailable';
    end if;
  end if;

  select id into v_id from public.conversations where trip_id = p_trip and sender_id = v_sender;
  if found then return v_id; end if;

  if private.blocked_between(v_trip.traveler_id, v_sender) then raise exception 'blocked'; end if;
  if (select count(*) from public.conversations where sender_id = v_me and created_at > now() - interval '1 day') >= 20 then
    raise exception 'too_many_requests';
  end if;
  insert into public.conversations (trip_id, sender_id, traveler_id) values (p_trip, v_sender, v_trip.traveler_id)
  on conflict (trip_id, sender_id) do update set trip_id = excluded.trip_id
  returning id into v_id;
  return v_id;
end $$;

create function public.send_message(p_conversation uuid, p_body text) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := private.require_account();
  c public.conversations;
  v_other uuid;
  v_body text := btrim(coalesce(p_body, ''));
  v_id bigint;
begin
  select * into c from public.conversations where id = p_conversation and v_me in (sender_id, traveler_id);
  if not found then raise exception 'conversation_not_found'; end if;
  if char_length(v_body) not between 1 and 2000 then raise exception 'message_invalid'; end if;
  v_other := case when v_me = c.sender_id then c.traveler_id else c.sender_id end;
  if private.blocked_between(v_me, v_other) then raise exception 'blocked'; end if;
  if (select count(*) from public.messages where author_id = v_me and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'too_many_requests';
  end if;
  insert into public.messages (conversation_id, author_id, body) values (c.id, v_me, v_body) returning id into v_id;
  update public.conversations
     set last_message_at = now(),
         sender_read_at = case when v_me = sender_id then now() else sender_read_at end,
         traveler_read_at = case when v_me = traveler_id then now() else traveler_read_at end
   where id = c.id;
  perform private.notify(v_other, (select display_name from public.profiles where id = v_me), v_body, '/chat/' || c.id);
  return v_id;
end $$;

create function public.mark_read(p_conversation uuid) returns void
language sql security definer set search_path = ''
as $$
  update public.conversations
     set sender_read_at = case when auth.uid() = sender_id then now() else sender_read_at end,
         traveler_read_at = case when auth.uid() = traveler_id then now() else traveler_read_at end
   where id = p_conversation and auth.uid() in (sender_id, traveler_id)
$$;

create function public.my_conversations(p_id uuid default null) returns table (
  id uuid, trip_id uuid, other_id uuid, other_name text, origin text, destination text, departure_date date,
  last_body text, last_at timestamptz, unread int, blocked boolean
)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.trip_id, o.id, o.display_name, r.origin, r.destination, t.departure_date, m.body, m.created_at,
    (select count(*)::int from public.messages x
      where x.conversation_id = c.id and x.author_id <> auth.uid()
        and x.created_at > case when auth.uid() = c.sender_id then c.sender_read_at else c.traveler_read_at end),
    private.blocked_between(c.sender_id, c.traveler_id)
  from public.conversations c
  join public.trips t on t.id = c.trip_id
  join public.routes r on r.id = t.route_id
  join public.profiles o on o.id = case when auth.uid() = c.sender_id then c.traveler_id else c.sender_id end
  left join lateral (
    select body, created_at from public.messages where conversation_id = c.id order by messages.id desc limit 1
  ) m on true
  where auth.uid() in (c.sender_id, c.traveler_id)
    and (p_id = c.id or (p_id is null and m.body is not null))
  order by coalesce(m.created_at, c.created_at) desc
  limit 200
$$;

-- ================================================================ Administration

create function public.resolve_dispute(p_booking uuid, p_outcome text, p_note text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_admin uuid := private.require_admin();
  b public.bookings := private.lock_booking(p_booking);
  v_text text;
begin
  if b.status <> 'disputed' then raise exception 'step_invalid'; end if;
  if char_length(btrim(coalesce(p_note, ''))) < 5 then raise exception 'reason_required'; end if;
  if p_outcome = 'refund' then
    perform private.close_booking(b, v_admin, 'dispute', b.total_cents);
    v_text := 'L''expéditeur est remboursé en totalité.';
  elsif p_outcome = 'pay' then
    update public.bookings set status = 'delivered', closed_at = now() where id = b.id;
    perform private.queue_money(b.id, 'transfer', b.base_cents);
    v_text := 'La livraison est confirmée et le voyageur est payé.';
  elsif p_outcome = 'resume' then
    update public.bookings set status = b.disputed_from, disputed_from = null where id = b.id;
    v_text := 'Le trajet du colis reprend.';
  else
    raise exception 'step_invalid';
  end if;
  perform private.log_event(b.id, 'resolved', v_admin, left(btrim(p_note), 1000));
  perform private.notify(b.sender_id, 'Litige réglé', v_text, '/parcel/' || b.id);
  perform private.notify(b.traveler_id, 'Litige réglé', v_text, '/parcel/' || b.id);
end $$;

create function public.close_report(p_report bigint) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_admin();
  update public.reports set closed_at = now() where id = p_report and closed_at is null;
end $$;

-- Un compte suspendu ne peut plus rien faire ; ses annonces ouvertes sont fermées.
create function public.suspend_user(p_user uuid, p_suspended boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_admin();
  update public.accounts set suspended = p_suspended where user_id = p_user;
  if not found then raise exception 'target_invalid'; end if;
  if p_suspended then
    update public.trips set status = 'closed' where traveler_id = p_user and status = 'open';
  end if;
end $$;

-- Relance un virement ou un remboursement en échec. Le compteur d'essais continue :
-- il distingue chaque demande envoyée à Stripe.
create function public.retry_money(p_job bigint) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_admin();
  update public.money_jobs set status = 'pending', run_after = now(), last_error = null
   where id = p_job and status = 'failed';
  if not found then raise exception 'step_invalid'; end if;
end $$;

-- ================================================================ Serveur (fonctions Supabase uniquement)

-- « state » : payable, paid (Stripe a encaissé) ou closed (délai dépassé ou réservation annulée).
create function public.svc_payment_context(p_booking uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare b public.bookings;
begin
  select * into b from public.bookings where id = p_booking and sender_id = p_user;
  if not found then raise exception 'booking_not_found'; end if;
  return jsonb_build_object(
    'state', case when b.charge_id is not null then 'paid'
                  when b.status = 'pending_payment' and b.hold_expires_at >= now() then 'payable'
                  else 'closed' end,
    'total_cents', b.total_cents, 'payment_intent_id', b.payment_intent_id, 'kg', b.kg
  );
end $$;

create function public.svc_attach_intent(p_booking uuid, p_intent text) returns void
language plpgsql security definer set search_path = ''
as $$
declare b public.bookings := private.lock_booking(p_booking);
begin
  if b.status <> 'pending_payment' then raise exception 'hold_expired'; end if;
  if b.payment_intent_id is not null and b.payment_intent_id <> p_intent then raise exception 'step_invalid'; end if;
  update public.bookings set payment_intent_id = p_intent where id = b.id;
end $$;

-- Appelée par le webhook Stripe, qui peut répéter ou retarder ses messages : sans effet en double.
create function public.svc_payment_succeeded(p_intent text, p_charge text, p_amount int) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  b public.bookings;
  v_trip public.trips;
begin
  select id into v_id from public.bookings where payment_intent_id = p_intent;
  if not found then return 'unknown'; end if;
  b := private.lock_booking(v_id);
  if b.charge_id is not null then return 'already_done'; end if;
  if p_amount <> b.total_cents then raise exception 'amount_mismatch'; end if;
  select * into v_trip from public.trips where id = b.trip_id;

  -- Payé trop tard : on reprend les kilos s'ils sont encore libres, sinon on rembourse tout.
  if b.status = 'expired' and v_trip.status = 'open' and v_trip.departure_date >= private.today()
     and v_trip.kg_left >= b.kg then
    update public.trips set kg_left = kg_left - b.kg where id = b.trip_id;
  elsif b.status <> 'pending_payment' then
    update public.bookings
       set charge_id = p_charge, status = 'cancelled', cancel_reason = 'late_payment', refund_cents = b.total_cents,
           closed_at = now()
     where id = b.id;
    perform private.queue_money(b.id, 'refund', b.total_cents);
    perform private.log_event(b.id, 'late_payment', null);
    perform private.notify(b.sender_id, 'Paiement remboursé',
      'La réservation n''était plus disponible. Vous êtes remboursé en totalité.', '/parcel/' || b.id);
    return 'refunded';
  end if;

  update public.bookings set charge_id = p_charge, status = 'paid', paid_at = now(), closed_at = null where id = b.id;
  perform private.log_event(b.id, 'paid', b.sender_id);
  perform private.notify(b.traveler_id, 'Nouveau colis réservé', b.kg || ' kg réservés et payés sur votre voyage.',
    '/parcel/' || b.id);
  return 'paid';
end $$;

-- La banque du client conteste le paiement : on gèle ce qui n'est pas encore parti.
create function public.svc_chargeback(p_intent text) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  b public.bookings;
begin
  select id into v_id from public.bookings where payment_intent_id = p_intent;
  if not found then return; end if;
  b := private.lock_booking(v_id);
  if exists (select 1 from public.reports where booking_id = b.id and reason = 'impaye') then return; end if;
  update public.money_jobs set status = 'failed', last_error = 'Paiement contesté par la banque'
   where booking_id = b.id and status in ('pending', 'waiting');
  if b.status in ('paid', 'handed_over', 'in_transit', 'arrived') then
    update public.bookings set status = 'disputed', disputed_from = b.status where id = b.id;
  end if;
  insert into public.reports (target_id, booking_id, reason, details)
  values (b.sender_id, b.id, 'impaye', 'La banque de l''expéditeur conteste le paiement.');
  perform private.log_event(b.id, 'chargeback', null);
  perform private.notify_admins('Paiement contesté', 'La banque d''un expéditeur conteste un paiement.');
end $$;

create function public.svc_identity_context(p_user uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v jsonb;
begin
  select jsonb_build_object('status', p.identity_status, 'session_id', a.identity_session_id,
                            'sessions', a.identity_sessions, 'suspended', a.suspended)
    into v from public.profiles p join public.accounts a on a.user_id = p.id where p.id = p_user;
  if v is null then raise exception 'profile_required'; end if;
  if (v ->> 'suspended')::boolean then raise exception 'account_suspended'; end if;
  return v;
end $$;

-- Chaque vérification est facturée : trois sessions au plus par compte. Reprendre la même ne compte pas.
create function public.svc_identity_started(p_user uuid, p_session text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.accounts
     set identity_sessions = identity_sessions + (identity_session_id is distinct from p_session)::int,
         identity_session_id = p_session
   where user_id = p_user and (identity_session_id = p_session or identity_sessions < 3);
  if not found then raise exception 'identity_limit'; end if;
  update public.profiles set identity_status = 'pending' where id = p_user and identity_status <> 'verified';
end $$;

create function public.svc_identity_result(p_user uuid, p_session text, p_verified boolean, p_first text, p_last text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_first text := btrim(coalesce(p_first, ''));
  v_last text := btrim(coalesce(p_last, ''));
begin
  if not exists (select 1 from public.accounts where user_id = p_user and identity_session_id = p_session) then return; end if;
  if exists (select 1 from public.profiles where id = p_user and identity_status = 'verified') then return; end if;
  if not p_verified then
    update public.profiles set identity_status = 'failed' where id = p_user;
    perform private.notify(p_user, 'Identité non vérifiée', 'Reprenez la vérification avec une photo plus nette.', '/account');
    return;
  end if;
  if v_first <> '' and v_last <> '' then
    update public.accounts set first_name = left(initcap(lower(v_first)), 60), last_name = left(initcap(lower(v_last)), 60)
     where user_id = p_user;
  end if;
  update public.profiles p
     set identity_status = 'verified',
         display_name = split_part(initcap(a.first_name), ' ', 1) || ' ' || upper(left(a.last_name, 1)) || '.'
    from public.accounts a where a.user_id = p.id and p.id = p_user;
  perform private.notify(p_user, 'Identité vérifiée', 'Vous pouvez publier votre voyage.', '/publish');
end $$;

create function public.svc_payout_context(p_user uuid) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare v jsonb;
begin
  select jsonb_build_object('account_id', stripe_account_id, 'enabled', payouts_enabled, 'suspended', suspended,
                            'first_name', first_name, 'last_name', last_name)
    into v from public.accounts where user_id = p_user;
  if v is null then raise exception 'profile_required'; end if;
  return v;
end $$;

create function public.svc_set_payouts(p_user uuid, p_account text, p_enabled boolean) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.accounts set stripe_account_id = p_account, payouts_enabled = p_enabled where user_id = p_user;
  if p_enabled then
    update public.money_jobs m set status = 'pending', run_after = now()
      from public.bookings b
     where b.id = m.booking_id and b.traveler_id = p_user and m.kind = 'transfer' and m.status = 'waiting';
  end if;
end $$;

-- Prend des tâches et les réserve 5 minutes : si le serveur tombe, elles seront reprises.
create function public.svc_claim_money(p_limit int default 10) returns table (
  id bigint, booking_id uuid, kind public.money_kind, amount_cents int, attempts int,
  payment_intent_id text, charge_id text, traveler_id uuid, account_id text, payouts_enabled boolean
)
language plpgsql security definer set search_path = ''
as $$
begin
  return query
  with claimed as (
    update public.money_jobs j set attempts = j.attempts + 1, run_after = now() + interval '5 minutes'
     where j.id in (
       select x.id from public.money_jobs x
        where x.status in ('pending', 'waiting') and x.run_after <= now()
        order by x.id limit p_limit for update skip locked
     )
    returning j.*
  )
  select c.id, c.booking_id, c.kind, c.amount_cents, c.attempts, b.payment_intent_id, b.charge_id, b.traveler_id,
         a.stripe_account_id, coalesce(a.payouts_enabled, false)
    from claimed c join public.bookings b on b.id = c.booking_id
    left join public.accounts a on a.user_id = b.traveler_id
   order by c.id;
end $$;

create function public.svc_finish_money(p_job bigint, p_result text, p_ref text default null, p_error text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  j public.money_jobs;
  v_traveler uuid;
begin
  select * into j from public.money_jobs where id = p_job for update;
  if not found or j.status in ('done', 'failed') then return; end if;
  select traveler_id into v_traveler from public.bookings where id = j.booking_id;

  if p_result = 'done' then
    update public.money_jobs set status = 'done', stripe_ref = p_ref, last_error = null, done_at = now() where id = j.id;
    if j.kind = 'transfer' then
      perform private.notify(v_traveler, 'Paiement envoyé',
        'Votre gain est en route vers votre compte bancaire.', '/parcel/' || j.booking_id);
    end if;
  elsif p_result = 'waiting' then
    -- Le voyageur n'a pas encore donné son compte bancaire : l'attente ne compte pas comme un échec.
    if j.status <> 'waiting' then
      perform private.notify(v_traveler, 'Ajoutez votre compte bancaire',
        'Votre gain vous attend. Il part dès que votre compte est ajouté.', '/account');
    end if;
    update public.money_jobs
       set status = 'waiting', attempts = attempts - 1, run_after = now() + interval '6 hours' where id = j.id;
  elsif j.attempts >= 8 then
    update public.money_jobs set status = 'failed', last_error = left(p_error, 500) where id = j.id;
    perform private.notify_admins('Paiement en échec', 'Un virement ou un remboursement a échoué 8 fois.');
  else
    update public.money_jobs
       set last_error = left(p_error, 500), run_after = now() + make_interval(mins => (2 ^ j.attempts)::int)
     where id = j.id;
  end if;
end $$;

create function public.svc_claim_pushes(p_limit int default 50) returns table (
  id bigint, title text, body text, url text, tokens text[]
)
language plpgsql security definer set search_path = ''
as $$
begin
  return query
  with claimed as (
    update public.notifications n set attempts = n.attempts + 1, run_after = now() + interval '2 minutes'
     where n.id in (
       select x.id from public.notifications x
        where x.sent_at is null and x.attempts < 5 and x.run_after <= now()
        order by x.id limit p_limit for update skip locked
     )
    returning n.*
  )
  select c.id, c.title, c.body, c.url,
         coalesce((select array_agg(p.token) from public.push_tokens p where p.user_id = c.user_id), '{}')
    from claimed c order by c.id;
end $$;

create function public.svc_finish_pushes(p_sent bigint[], p_dead_tokens text[]) returns void
language sql security definer set search_path = ''
as $$
  update public.notifications set sent_at = now() where id = any (p_sent);
  delete from public.push_tokens where token = any (p_dead_tokens);
$$;

create function public.svc_photo_trash(p_limit int default 100) returns setof text
language sql stable security definer set search_path = ''
as $$ select path from private.photo_trash order by created_at limit p_limit $$;

create function public.svc_photos_deleted(p_paths text[]) returns void
language sql security definer set search_path = ''
as $$ delete from private.photo_trash where path = any (p_paths) $$;

-- Efface les données personnelles. Les montants restent, la comptabilité l'exige.
create function public.svc_delete_account(p_user uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  b public.bookings;
begin
  if exists (select 1 from public.bookings
              where p_user in (sender_id, traveler_id)
                and status in ('paid', 'handed_over', 'in_transit', 'arrived', 'disputed')) then
    raise exception 'active_bookings';
  end if;
  if exists (select 1 from public.money_jobs j join public.bookings k on k.id = j.booking_id
              where p_user in (k.sender_id, k.traveler_id) and j.status <> 'done') then
    raise exception 'payment_pending';
  end if;

  for v_id in select id from public.bookings
               where p_user in (sender_id, traveler_id) and status = 'pending_payment' order by trip_id, id
  loop
    b := private.lock_booking(v_id);
    if b.status = 'pending_payment' then perform private.close_booking(b, p_user, 'account_deleted', 0); end if;
  end loop;
  update public.trips set status = 'cancelled' where traveler_id = p_user and status = 'open';

  insert into private.photo_trash (path)
  select distinct unnest(photo_paths) from public.bookings where sender_id = p_user on conflict do nothing;
  update public.bookings
     set recipient_name = null, recipient_phone = null, details = null, photo_paths = '{}'
   where sender_id = p_user;
  update public.messages set body = 'Message supprimé' where author_id = p_user;
  delete from public.blocks where p_user in (blocker_id, blocked_id);
  delete from public.push_tokens where user_id = p_user;
  delete from public.notifications where user_id = p_user;
  delete from public.accounts where user_id = p_user;
  update public.profiles
     set display_name = 'Compte supprimé', identity_status = 'none', deleted_at = now()
   where id = p_user;
end $$;

-- ================================================================ Tâches régulières

-- Chaque matin : sans confirmation du voyageur, l'expéditeur sera remboursé. On le prévient une fois.
create function private.daily() returns void
language plpgsql security definer set search_path = ''
as $$
declare b record;
begin
  for b in select k.id, k.traveler_id from public.bookings k join public.trips t on t.id = k.trip_id
            where k.status = 'paid' and t.departure_date <= private.today()
              and not exists (select 1 from public.booking_events e where e.booking_id = k.id and e.kind = 'reminder')
  loop
    perform private.log_event(b.id, 'reminder', null);
    perform private.notify(b.traveler_id, 'Avez-vous pris ce colis ?',
      'Confirmez-le aujourd''hui. Sinon, l''expéditeur sera remboursé.', '/parcel/' || b.id);
  end loop;
end $$;

-- Chaque heure : aucun paiement ne reste bloqué si quelqu'un oublie d'agir.
create function private.hourly() returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  b public.bookings;
begin
  -- Avion parti sans le colis : remboursement total.
  for v_id in select k.id from public.bookings k join public.trips t on t.id = k.trip_id
               where k.status = 'paid' and t.departure_date < private.today() - 1 order by k.trip_id, k.id
  loop
    b := private.lock_booking(v_id);
    if b.status = 'paid' then
      perform private.close_booking(b, null, 'not_handed_over', b.total_cents);
      perform private.notify(b.sender_id, 'Colis non remis',
        'Le voyage est passé sans votre colis. Vous êtes remboursé en totalité.', '/parcel/' || b.id);
    end if;
  end loop;

  -- Toujours pas de code longtemps après le départ : un administrateur regarde.
  for v_id in select k.id from public.bookings k join public.trips t on t.id = k.trip_id
               where k.status in ('handed_over', 'in_transit', 'arrived')
                 and t.departure_date < private.today() - (select stale_after_days from public.settings)
               order by k.trip_id, k.id
  loop
    b := private.lock_booking(v_id);
    if b.status in ('handed_over', 'in_transit', 'arrived') then
      update public.bookings set status = 'disputed', disputed_from = b.status where id = b.id;
      perform private.log_event(b.id, 'disputed', null, 'Livraison non confirmée dans les délais');
      perform private.notify_admins('Livraison non confirmée', 'Un colis attend son code depuis trop longtemps.');
    end if;
  end loop;

  -- Vie privée : photos et coordonnées du destinataire effacées 90 jours après la fin.
  insert into private.photo_trash (path)
  select distinct unnest(photo_paths) from public.bookings where closed_at < now() - interval '90 days'
  on conflict do nothing;
  update public.bookings
     set photo_paths = '{}', recipient_phone = null, recipient_name = split_part(recipient_name, ' ', 1), details = null
   where closed_at < now() - interval '90 days' and (recipient_phone is not null or photo_paths <> '{}');
  -- Photos envoyées sans réservation derrière.
  insert into private.photo_trash (path)
  select o.name from storage.objects o
   where o.bucket_id = 'parcel-photos' and o.created_at < now() - interval '1 day'
     and not exists (select 1 from public.bookings k where o.name = any (k.photo_paths))
  on conflict do nothing;
  delete from public.notifications where created_at < now() - interval '30 days';
end $$;

-- ================================================================ Qui peut appeler quoi

revoke all on all functions in schema public from public, anon, authenticated, service_role;

grant execute on function
  public.me(), public.save_profile(text, text, text), public.save_push_token(text), public.drop_push_token(text),
  public.publish_trip(text, date, int, int, text, text), public.close_trip(uuid), public.cancel_trip(uuid),
  public.advance_trip(uuid, public.booking_status),
  public.create_booking(uuid, int, text[], text, text[], text, text, boolean, int),
  public.cancel_booking(uuid, text), public.accept_parcel(uuid), public.confirm_delivery(uuid, text),
  public.renew_code(uuid), public.rate_booking(uuid, int, text), public.open_dispute(uuid, text),
  public.report_user(uuid, text, text, uuid, uuid), public.block_user(uuid), public.unblock_user(uuid),
  public.my_blocks(), public.open_conversation(uuid, uuid), public.send_message(uuid, text), public.mark_read(uuid),
  public.my_conversations(uuid), public.resolve_dispute(uuid, text, text), public.close_report(bigint),
  public.suspend_user(uuid, boolean), public.retry_money(bigint)
to authenticated;

grant execute on function
  public.svc_payment_context(uuid, uuid), public.svc_attach_intent(uuid, text),
  public.svc_payment_succeeded(text, text, int), public.svc_chargeback(text),
  public.svc_identity_context(uuid), public.svc_identity_started(uuid, text),
  public.svc_identity_result(uuid, text, boolean, text, text), public.svc_payout_context(uuid),
  public.svc_set_payouts(uuid, text, boolean), public.svc_claim_money(int),
  public.svc_finish_money(bigint, text, text, text), public.svc_claim_pushes(int),
  public.svc_finish_pushes(bigint[], text[]), public.svc_photo_trash(int), public.svc_photos_deleted(text[]),
  public.svc_delete_account(uuid)
to service_role;
