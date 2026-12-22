-- Zémi : tables, droits de lecture et règles d'accès.
--
-- Principe : le téléphone ne peut écrire dans AUCUNE table. Toute modification passe
-- par les fonctions de 20261222100100_functions.sql, qui vérifient chaque règle.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to anon, authenticated, service_role;

-- Rien n'est ouvert par défaut : chaque droit est donné explicitement plus bas.
alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges in schema public revoke all on functions from anon, authenticated, service_role;
alter default privileges revoke execute on functions from public;

-- ---------------------------------------------------------------- Types

create type public.identity_status as enum ('none', 'pending', 'verified', 'failed');
create type public.trip_status as enum ('open', 'closed', 'cancelled');
create type public.booking_status as enum (
  'pending_payment', -- kilos bloqués le temps de payer
  'expired',         -- jamais payé, kilos rendus
  'paid',            -- payé, colis pas encore remis au voyageur
  'handed_over',     -- colis contrôlé et confié au voyageur
  'in_transit',
  'arrived',
  'delivered',       -- code du destinataire validé, voyageur payé
  'disputed',        -- argent bloqué, un administrateur tranche
  'cancelled'
);
create type public.money_kind as enum ('transfer', 'refund');
create type public.money_status as enum ('pending', 'waiting', 'done', 'failed');

-- ---------------------------------------------------------------- Réglages

create table public.settings (
  id boolean primary key default true check (id),
  fee_bps int not null default 500 check (fee_bps between 0 and 3000),              -- 500 = 5 %
  fee_min_cents int not null default 200 check (fee_min_cents between 0 and 2000),  -- 2 € minimum
  keep_fee_on_sender_cancel boolean not null default true,
  hold_minutes int not null default 15 check (hold_minutes between 5 and 60),
  max_days_ahead int not null default 60 check (max_days_ahead > 0),
  stale_after_days int not null default 14 check (stale_after_days > 0),
  -- Stripe ne garde pas l'argent d'un client plus de 90 jours hors États-Unis.
  check (max_days_ahead + stale_after_days <= 80)
);
insert into public.settings default values;

create table public.routes (
  id text primary key check (id ~ '^[A-Z]{3}-[A-Z]{3}$'),
  origin text not null,
  destination text not null,
  destination_prefix text not null check (destination_prefix ~ '^\+[0-9]{1,4}$'),
  suggested_price_cents int not null check (suggested_price_cents > 0),
  max_price_cents int not null check (max_price_cents >= suggested_price_cents),
  active boolean not null default false,
  position int not null default 0
);
-- Prix plafonné à 10 € le kilo : aucune annonce ne dépasse les 11 € relevés chez un concurrent.
insert into public.routes values
  ('PAR-COO', 'Paris', 'Cotonou', '+229', 800, 1000, true, 1),
  ('PAR-DKR', 'Paris', 'Dakar', '+221', 800, 1000, false, 2);

-- ---------------------------------------------------------------- Personnes

-- Partie visible par les autres. L'identifiant est celui de auth.users, sans clé
-- étrangère : un compte supprimé est anonymisé, mais ses anciens colis restent.
create table public.profiles (
  id uuid primary key,
  display_name text not null check (char_length(display_name) between 2 and 70),
  identity_status public.identity_status not null default 'none',
  rating_sum int not null default 0,
  rating_count int not null default 0,
  rating numeric generated always as (
    case when rating_count > 0 then round(rating_sum::numeric / rating_count, 1) end
  ) stored,
  deliveries int not null default 0,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- Partie privée : lue seulement à travers la fonction me().
create table public.accounts (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  first_name text not null check (char_length(first_name) between 1 and 60),
  last_name text not null check (char_length(last_name) between 1 and 60),
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  stripe_account_id text unique,
  payouts_enabled boolean not null default false,
  identity_session_id text,
  identity_sessions int not null default 0,
  suspended boolean not null default false,
  created_at timestamptz not null default now()
);

create table private.admins (user_id uuid primary key);

create table public.blocks (
  blocker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index blocks_blocked on public.blocks (blocked_id);

-- ---------------------------------------------------------------- Voyages et colis

create table public.trips (
  id uuid primary key default gen_random_uuid(),
  traveler_id uuid not null references public.profiles (id),
  route_id text not null references public.routes (id),
  departure_date date not null,
  kg_total int not null check (kg_total between 1 and 46),
  kg_left int not null,
  price_cents int not null check (price_cents between 100 and 10000),
  pickup_place text not null check (char_length(pickup_place) between 3 and 120),
  dropoff_place text not null check (char_length(dropoff_place) between 3 and 120),
  status public.trip_status not null default 'open',
  created_at timestamptz not null default now(),
  check (kg_left between 0 and kg_total)
);
create index trips_search on public.trips (route_id, departure_date) where status = 'open';
create index trips_traveler on public.trips (traveler_id, departure_date desc);

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id),
  sender_id uuid not null references public.profiles (id),
  traveler_id uuid not null references public.profiles (id),
  kg int not null check (kg between 1 and 46),
  price_cents int not null check (price_cents > 0),
  base_cents int not null check (base_cents = kg * price_cents),
  fee_cents int not null check (fee_cents >= 0),
  total_cents int not null check (total_cents = base_cents + fee_cents),
  contents text[] not null,
  details text check (char_length(details) <= 300),
  photo_paths text[] not null default '{}',
  recipient_name text,
  recipient_phone text,
  declared_at timestamptz not null default now(),
  status public.booking_status not null default 'pending_payment',
  hold_expires_at timestamptz not null,
  payment_intent_id text unique,
  charge_id text,
  code_attempts int not null default 0,
  disputed_from public.booking_status,
  cancel_reason text,
  refund_cents int,
  paid_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  check (sender_id <> traveler_id)
);
create index bookings_trip on public.bookings (trip_id);
create index bookings_sender on public.bookings (sender_id, created_at desc);
create index bookings_traveler on public.bookings (traveler_id, created_at desc);
create index bookings_holds on public.bookings (hold_expires_at) where status = 'pending_payment';

-- À part des colis : le voyageur peut lire le colis, jamais le code.
create table public.booking_codes (
  booking_id uuid primary key references public.bookings (id) on delete cascade,
  code text not null check (code ~ '^[0-9]{4}$')
);

create table public.booking_events (
  id bigint generated always as identity primary key,
  booking_id uuid not null references public.bookings (id) on delete cascade,
  kind text not null,
  actor_id uuid,
  note text,
  created_at timestamptz not null default now()
);
create index booking_events_booking on public.booking_events (booking_id, id);

create table public.reviews (
  booking_id uuid primary key references public.bookings (id),
  author_id uuid not null references public.profiles (id),
  target_id uuid not null references public.profiles (id),
  stars int not null check (stars between 1 and 5),
  comment text check (char_length(comment) <= 500),
  created_at timestamptz not null default now()
);
create index reviews_target on public.reviews (target_id, created_at desc);

-- ---------------------------------------------------------------- Messages et signalements

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id),
  sender_id uuid not null references public.profiles (id),
  traveler_id uuid not null references public.profiles (id),
  sender_read_at timestamptz not null default now(),
  traveler_read_at timestamptz not null default now(),
  last_message_at timestamptz,
  created_at timestamptz not null default now(),
  unique (trip_id, sender_id),
  check (sender_id <> traveler_id)
);
create index conversations_sender on public.conversations (sender_id);
create index conversations_traveler on public.conversations (traveler_id);

create table public.messages (
  id bigint generated always as identity primary key,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  author_id uuid not null references public.profiles (id),
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index messages_conversation on public.messages (conversation_id, id desc);
create index messages_author on public.messages (author_id, created_at desc);

create table public.reports (
  id bigint generated always as identity primary key,
  reporter_id uuid references public.profiles (id),
  target_id uuid references public.profiles (id),
  booking_id uuid references public.bookings (id),
  conversation_id uuid references public.conversations (id),
  reason text not null check (reason in ('contenu_interdit', 'arnaque', 'comportement', 'paiement_hors_app', 'impaye', 'autre')),
  details text check (char_length(details) <= 1000),
  closed_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- Files d'attente du serveur

-- Un colis donne lieu à un virement OU à un remboursement, jamais aux deux :
-- c'est la contrainte unique sur booking_id qui le garantit.
create table public.money_jobs (
  id bigint generated always as identity primary key,
  booking_id uuid not null unique references public.bookings (id),
  kind public.money_kind not null,
  amount_cents int not null check (amount_cents > 0),
  status public.money_status not null default 'pending',
  attempts int not null default 0,
  run_after timestamptz not null default now(),
  stripe_ref text,
  last_error text,
  created_at timestamptz not null default now(),
  done_at timestamptz
);
create index money_jobs_todo on public.money_jobs (run_after) where status in ('pending', 'waiting');

create table public.push_tokens (
  token text primary key check (char_length(token) between 10 and 200),
  user_id uuid not null references public.profiles (id) on delete cascade,
  updated_at timestamptz not null default now()
);
create index push_tokens_user on public.push_tokens (user_id);

create table public.notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  title text not null,
  body text not null,
  url text not null,
  attempts int not null default 0,
  run_after timestamptz not null default now(),
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_todo on public.notifications (run_after) where sent_at is null;

-- Photos à effacer du stockage (l'effacement passe par l'API Storage, pas par SQL).
create table private.photo_trash (
  path text primary key,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- Aides aux règles d'accès

create function private.today() returns date
language sql stable set search_path = ''
as $$ select (now() at time zone 'Europe/Paris')::date $$;

create function private.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from private.admins where user_id = (select auth.uid())) $$;

create function private.blocked_between(p_a uuid, p_b uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.blocks
    where (blocker_id = p_a and blocked_id = p_b) or (blocker_id = p_b and blocked_id = p_a)
  )
$$;

-- Garde l'annonce lisible pour l'expéditeur après le départ ou l'annulation.
create function private.follows_trip(p_trip uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.bookings where trip_id = p_trip and sender_id = (select auth.uid()))
      or exists (select 1 from public.conversations where trip_id = p_trip and sender_id = (select auth.uid()))
$$;

-- Un voyageur est public ; un expéditeur n'est visible que par ses voyageurs.
create function private.can_see_profile(p_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.trips where traveler_id = p_id)
      or exists (select 1 from public.bookings
                 where sender_id = p_id and traveler_id = (select auth.uid()) and paid_at is not null)
      or exists (select 1 from public.conversations where sender_id = p_id and traveler_id = (select auth.uid()))
$$;

create function private.in_conversation(p_conversation uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.conversations
    where id = p_conversation and (select auth.uid()) in (sender_id, traveler_id)
  )
$$;

create function private.is_reported(p_conversation uuid) returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.reports where conversation_id = p_conversation) $$;

create function private.can_see_booking(p_booking uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.bookings
    where id = p_booking
      and (sender_id = (select auth.uid())
           or (traveler_id = (select auth.uid()) and paid_at is not null)
           or (select private.is_admin()))
  )
$$;

create function private.can_see_photo(p_path text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.bookings
    where p_path = any (photo_paths)
      and ((traveler_id = (select auth.uid()) and paid_at is not null) or (select private.is_admin()))
  )
$$;

grant execute on function
  private.today(), private.is_admin(), private.blocked_between(uuid, uuid), private.follows_trip(uuid),
  private.can_see_profile(uuid), private.in_conversation(uuid), private.is_reported(uuid),
  private.can_see_booking(uuid), private.can_see_photo(text)
to anon, authenticated;

-- ---------------------------------------------------------------- Règles d'accès (lecture seule)

alter table public.settings enable row level security;
alter table public.routes enable row level security;
alter table public.profiles enable row level security;
alter table public.accounts enable row level security;
alter table public.blocks enable row level security;
alter table public.trips enable row level security;
alter table public.bookings enable row level security;
alter table public.booking_codes enable row level security;
alter table public.booking_events enable row level security;
alter table public.reviews enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.reports enable row level security;
alter table public.money_jobs enable row level security;
alter table public.push_tokens enable row level security;
alter table public.notifications enable row level security;
alter table private.admins enable row level security;
alter table private.photo_trash enable row level security;

create policy read_all on public.settings for select to anon, authenticated using (true);
-- Un trajet fermé reste lisible, sinon il disparaîtrait des colis déjà envoyés.
create policy read_all on public.routes for select to anon, authenticated using (true);
create policy read_visible on public.profiles for select to anon, authenticated
  using (id = (select auth.uid()) or private.can_see_profile(id) or (select private.is_admin()));
create policy read_own on public.blocks for select to authenticated using (blocker_id = (select auth.uid()));

create policy read_open_or_mine on public.trips for select to anon, authenticated using (
  traveler_id = (select auth.uid())
  or (status = 'open' and departure_date >= private.today()
      and not private.blocked_between(traveler_id, (select auth.uid())))
  or private.follows_trip(id)
  or (select private.is_admin())
);

create policy read_mine on public.bookings for select to authenticated using (
  sender_id = (select auth.uid())
  or (traveler_id = (select auth.uid()) and paid_at is not null)
  or (select private.is_admin())
);
create policy read_as_sender on public.booking_codes for select to authenticated using (
  exists (select 1 from public.bookings b
          where b.id = booking_id and b.sender_id = (select auth.uid()) and b.paid_at is not null)
);
create policy read_mine on public.booking_events for select to authenticated using (private.can_see_booking(booking_id));
create policy read_all on public.reviews for select to anon, authenticated using (true);

create policy read_mine on public.conversations for select to authenticated using (
  (select auth.uid()) in (sender_id, traveler_id) or ((select private.is_admin()) and private.is_reported(id))
);
create policy read_mine on public.messages for select to authenticated using (
  private.in_conversation(conversation_id) or ((select private.is_admin()) and private.is_reported(conversation_id))
);

create policy admin_only on public.reports for select to authenticated using ((select private.is_admin()));
create policy admin_only on public.money_jobs for select to authenticated using ((select private.is_admin()));

-- Colonnes lisibles. Les références Stripe et le nombre d'essais de code restent sur le serveur.
revoke all on all tables in schema public from anon, authenticated, service_role;
revoke all on all sequences in schema public from anon, authenticated, service_role;

grant select on public.settings, public.routes, public.trips to anon, authenticated;
grant select (id, display_name, identity_status, rating, rating_count, deliveries, created_at)
  on public.profiles to anon, authenticated;
grant select (booking_id, target_id, stars, comment, created_at) on public.reviews to anon, authenticated;
grant select on public.blocks, public.booking_codes, public.booking_events, public.conversations,
  public.messages, public.reports, public.money_jobs to authenticated;
grant select (id, trip_id, sender_id, traveler_id, kg, price_cents, base_cents, fee_cents, total_cents,
  contents, details, photo_paths, recipient_name, recipient_phone, status, hold_expires_at,
  disputed_from, cancel_reason, refund_cents, paid_at, closed_at, created_at)
  on public.bookings to authenticated;
