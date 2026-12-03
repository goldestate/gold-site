-- Run this once in the Supabase SQL Editor (Project -> SQL Editor -> New query -> Run).
-- Creates everything the site needs on a fresh project: listings and their photo
-- bucket, the Rental Desk, and (at the end) the neighbourhood directory and rate
-- limiting from supabase/migrations.

create table if not exists public.properties (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  location text not null,
  property_type text not null,
  unit_type text not null,
  price numeric not null default 0,
  -- What `price` covers. Stored, never derived from property_type: rentals were
  -- previously assumed per-day, so a monthly listing rendered ~30x understated.
  -- Defaults to 'total' (renders no suffix) so a missing value fails silent
  -- rather than asserting a wrong period.
  price_period text not null default 'total'
    check (price_period in ('daily', 'monthly', 'quarterly', 'yearly', 'total')),
  bedrooms integer not null default 0,
  bathrooms integer not null default 0,
  area numeric not null default 0,
  description text not null default '',
  images jsonb not null default '[]'::jsonb,
  tone text not null default 'color',
  published boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists properties_published_idx on public.properties (published);
create index if not exists properties_created_at_idx on public.properties (created_at desc);

-- The app talks to this table exclusively through the server-side service role key,
-- which bypasses row level security entirely, so RLS stays enabled with no public
-- policies -- the table is not reachable from a browser using the publishable/anon key.
alter table public.properties enable row level security;

-- Public bucket: object bytes are served straight from the public URL without
-- going through row level security, so no storage.objects policies are needed
-- for reads. Writes still require the service role key, used only server-side.
insert into storage.buckets (id, name, public)
values ('property-photos', 'property-photos', true)
on conflict (id) do nothing;

-- ============================================================
-- Rental Desk (Phase 1): brokers submit rental requirements,
-- owners list rentals, matches links the two together.
-- ============================================================

create table if not exists public.brokers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  company text,
  phone text,
  whatsapp text,
  email text,
  status text not null default 'guest'
    check (status in ('guest', 'registered', 'verified')),
  created_at timestamptz not null default now()
);

create table if not exists public.owners (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text,
  whatsapp text,
  email text,
  created_at timestamptz not null default now()
);

-- Backs rental_requests.reference_code (format RR-#####).
create sequence if not exists public.rental_request_reference_seq;

create table if not exists public.rental_requests (
  id uuid primary key default gen_random_uuid(),
  broker_id uuid not null references public.brokers (id),
  property_type text not null
    check (property_type in ('apartment', 'villa', 'office', 'retail', 'chalet', 'other')),
  location text not null,
  budget_min numeric,
  budget_max numeric,
  bedrooms integer,
  furnished boolean,
  move_in_date date,
  rental_period text
    check (rental_period in ('monthly', 'yearly', 'short_term')),
  notes text,
  status text not null default 'new'
    check (status in ('new', 'matching', 'matches_sent', 'closed', 'expired')),
  reference_code text not null unique
    default ('RR-' || lpad(nextval('public.rental_request_reference_seq')::text, 5, '0')),
  created_at timestamptz not null default now()
);

create table if not exists public.rental_listings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.owners (id),
  property_type text not null
    check (property_type in ('apartment', 'villa', 'office', 'retail', 'chalet', 'other')),
  location text not null,
  price numeric not null default 0,
  bedrooms integer,
  furnished boolean,
  available_from date,
  -- Same pattern as properties.images: URLs of files uploaded to the
  -- rental-photos storage bucket below, stored as a JSON array.
  photos jsonb not null default '[]'::jsonb,
  status text not null default 'pending_review'
    check (status in ('pending_review', 'active', 'rented', 'inactive')),
  created_at timestamptz not null default now()
);

create table if not exists public.matches (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.rental_requests (id),
  listing_id uuid not null references public.rental_listings (id),
  match_score integer not null check (match_score between 0 and 100),
  sent_to_broker boolean not null default false,
  sent_at timestamptz,
  broker_response text
    check (broker_response in ('interested', 'not_interested', 'no_response')),
  created_at timestamptz not null default now()
);

-- Foreign key indexes
create index if not exists rental_requests_broker_id_idx on public.rental_requests (broker_id);
create index if not exists rental_listings_owner_id_idx on public.rental_listings (owner_id);
create index if not exists matches_request_id_idx on public.matches (request_id);
create index if not exists matches_listing_id_idx on public.matches (listing_id);

-- Matching-field indexes
create index if not exists rental_requests_property_type_idx on public.rental_requests (property_type);
create index if not exists rental_requests_location_idx on public.rental_requests (location);
create index if not exists rental_requests_status_idx on public.rental_requests (status);

create index if not exists rental_listings_property_type_idx on public.rental_listings (property_type);
create index if not exists rental_listings_location_idx on public.rental_listings (location);
create index if not exists rental_listings_status_idx on public.rental_listings (status);

-- Row level security: as with properties, the app's primary access path is
-- the server-side service role key, which bypasses RLS entirely. There is
-- no Supabase Auth identity in play here, so there's no way to scope reads
-- to "your own" rows -- rental_requests and rental_listings accept direct
-- anonymous inserts (for public "submit a requirement" / "list a rental"
-- forms) but no table grants anonymous SELECT, so nobody can read anyone
-- else's submissions, including their own, over the anon key.
alter table public.brokers enable row level security;
alter table public.owners enable row level security;
alter table public.rental_requests enable row level security;
alter table public.rental_listings enable row level security;
alter table public.matches enable row level security;

drop policy if exists "Anon can submit rental requests" on public.rental_requests;
create policy "Anon can submit rental requests"
  on public.rental_requests
  for insert
  to anon
  with check (true);

drop policy if exists "Anon can submit rental listings" on public.rental_listings;
create policy "Anon can submit rental listings"
  on public.rental_listings
  for insert
  to anon
  with check (true);

-- Same public-bucket pattern as property-photos: object bytes are served
-- straight from the public URL, so no storage.objects policies are needed
-- for reads. Writes still require the service role key, used only server-side.
insert into storage.buckets (id, name, public)
values ('rental-photos', 'rental-photos', true)
on conflict (id) do nothing;

-- Rental Desk (Phase 2): the public forms upsert a broker/owner by phone
-- number on every submission, so phone must be required and unique.
alter table public.brokers alter column phone set not null;
create unique index if not exists brokers_phone_key on public.brokers (phone);

alter table public.owners alter column phone set not null;
create unique index if not exists owners_phone_key on public.owners (phone);

-- ============================================================
-- Rental Desk (Phase 3): automatic matching engine
-- ============================================================
-- property_type is a hard filter, not a weighted dimension: a request for
-- an apartment is never matched against a villa listing, no matter how
-- well everything else lines up. Every other dimension below is weighted
-- and still contributes even when it's a poor fit, so a listing that's
-- strong everywhere else can still clear the insert threshold despite one
-- weak spot (e.g. a slightly-off location on an otherwise perfect match).
--
-- Weights (sum to 1.0): budget fit 30%, location 25%, bedrooms 20%,
-- furnished 15%, availability 10%.

-- A unique pair prevents duplicate rows if a listing cycles through
-- active/inactive/active (each activation re-runs the matching pass).
create unique index if not exists matches_request_listing_key on public.matches (request_id, listing_id);

create or replace function public.rental_match_score(
  p_request public.rental_requests,
  p_listing public.rental_listings
) returns integer
language plpgsql
as $$
declare
  budget_score numeric := 1;
  location_score numeric;
  bedrooms_score numeric := 1;
  furnished_score numeric := 1;
  availability_score numeric := 1;
  lo numeric;
  hi numeric;
begin
  -- Budget fit: full credit inside [budget_min, budget_max] (an unset bound
  -- is treated as unbounded on that side); linear decay to 0 once the price
  -- is 100% outside the nearest bound. Guard both bounds against being
  -- exactly 0 to avoid a division by zero on that edge case.
  if p_request.budget_min is not null or p_request.budget_max is not null then
    lo := coalesce(p_request.budget_min, 0);
    hi := p_request.budget_max;
    if hi is not null and p_listing.price > hi then
      budget_score := case when hi = 0 then 0 else greatest(0, 1 - (p_listing.price - hi) / hi) end;
    elsif p_listing.price < lo then
      budget_score := case when lo = 0 then 0 else greatest(0, 1 - (lo - p_listing.price) / lo) end;
    else
      budget_score := 1;
    end if;
  end if;

  -- Location: this taxonomy is five broad regions with no notion of
  -- "nearby," so it's a plain binary match.
  location_score := case when p_request.location = p_listing.location then 1 else 0 end;

  -- Bedrooms: the request asks for a minimum; a bigger listing is a full
  -- match, a smaller one loses credit in proportion to the shortfall.
  if p_request.bedrooms is not null and p_request.bedrooms > 0 then
    bedrooms_score := least(1, coalesce(p_listing.bedrooms, 0)::numeric / p_request.bedrooms);
  end if;

  -- Furnished: no stated preference, or an owner who hasn't specified,
  -- shouldn't be penalized like a genuine mismatch would be.
  if p_request.furnished is not null then
    if p_listing.furnished is null then
      furnished_score := 0.5;
    else
      furnished_score := case when p_request.furnished = p_listing.furnished then 1 else 0 end;
    end if;
  end if;

  -- Availability: the listing must be ready by the requested move-in date;
  -- lateness decays to 0 over a month, unspecified dates get full credit.
  if p_request.move_in_date is not null and p_listing.available_from is not null then
    if p_listing.available_from <= p_request.move_in_date then
      availability_score := 1;
    else
      availability_score := greatest(0, 1 - (p_listing.available_from - p_request.move_in_date) / 30.0);
    end if;
  end if;

  return round(
    100 * (
      0.30 * budget_score +
      0.25 * location_score +
      0.20 * bedrooms_score +
      0.15 * furnished_score +
      0.10 * availability_score
    )
  )::integer;
end;
$$;

-- Scores p_request against every active listing of the same property_type
-- and inserts the matches that clear 50, best first. Bumps the request out
-- of 'new' once it has at least one candidate; never touches a request
-- that has already moved past 'new' (matching/matches_sent/closed/expired).
create or replace function public.generate_matches_for_request(p_request_id uuid)
returns void
language plpgsql
as $$
declare
  v_request public.rental_requests;
  v_inserted integer;
begin
  select * into v_request from public.rental_requests where id = p_request_id;
  if not found then
    return;
  end if;

  with scored as (
    select listing.id as listing_id, public.rental_match_score(v_request, listing) as score
    from public.rental_listings listing
    where listing.status = 'active'
      and listing.property_type = v_request.property_type
  )
  insert into public.matches (request_id, listing_id, match_score)
  select v_request.id, listing_id, score
  from scored
  where score > 50
  order by score desc
  on conflict (request_id, listing_id) do nothing;

  get diagnostics v_inserted = row_count;

  if v_inserted > 0 and v_request.status = 'new' then
    update public.rental_requests set status = 'matching' where id = v_request.id;
  end if;
end;
$$;

-- Scores p_listing against every open request (status 'new' or 'matching')
-- of the same property_type and inserts the matches that clear 50, best
-- first. Bumps any newly-matched request out of 'new' the same way.
create or replace function public.generate_matches_for_listing(p_listing_id uuid)
returns void
language plpgsql
as $$
declare
  v_listing public.rental_listings;
begin
  select * into v_listing from public.rental_listings where id = p_listing_id;
  if not found or v_listing.status <> 'active' then
    return;
  end if;

  with scored as (
    select req.id as request_id, public.rental_match_score(req, v_listing) as score
    from public.rental_requests req
    where req.status in ('new', 'matching')
      and req.property_type = v_listing.property_type
  ),
  inserted as (
    insert into public.matches (request_id, listing_id, match_score)
    select request_id, v_listing.id, score
    from scored
    where score > 50
    order by score desc
    on conflict (request_id, listing_id) do nothing
    returning request_id
  )
  update public.rental_requests
  set status = 'matching'
  where id in (select request_id from inserted)
    and status = 'new';
end;
$$;

create or replace function public.trg_rental_request_match()
returns trigger
language plpgsql
as $$
begin
  perform public.generate_matches_for_request(new.id);
  return new;
end;
$$;

drop trigger if exists rental_requests_match_trigger on public.rental_requests;
create trigger rental_requests_match_trigger
  after insert on public.rental_requests
  for each row execute function public.trg_rental_request_match();

create or replace function public.trg_rental_listing_match()
returns trigger
language plpgsql
as $$
begin
  if new.status = 'active' and old.status is distinct from 'active' then
    perform public.generate_matches_for_listing(new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists rental_listings_match_trigger on public.rental_listings;
create trigger rental_listings_match_trigger
  after update of status on public.rental_listings
  for each row execute function public.trg_rental_listing_match();

-- ============================================================
-- Rental Desk: fold GOLD's own rental inventory into the matching pool
-- ============================================================
-- Every `properties` row with property_type = 'rental' -- published or
-- not, since public-site visibility and rental-desk matching eligibility
-- are separate concerns -- is mirrored into rental_listings under a
-- synthetic "GOLD" owner, so the existing matching engine and admin UI
-- need zero special-casing to also consider in-house inventory.

-- ON DELETE SET NULL is a defensive backup only; the BEFORE DELETE trigger
-- below does this proactively so the DELETE never needs to fall back on it.
alter table public.rental_listings
  add column if not exists source_property_id uuid references public.properties (id) on delete set null;

create unique index if not exists rental_listings_source_property_id_key
  on public.rental_listings (source_property_id)
  where source_property_id is not null;

-- properties.unit_type is a finer-grained taxonomy than rental_listings'
-- property_type; this collapses it onto the closest equivalent.
create or replace function public.map_unit_type_to_rental_property_type(p_unit_type text)
returns text
language sql
immutable
as $$
  select case p_unit_type
    when 'apartment' then 'apartment'
    when 'duplex' then 'apartment'
    when 'penthouse' then 'apartment'
    when 'studio' then 'apartment'
    when 'villa' then 'villa'
    when 'townhouse' then 'villa'
    when 'twinhouse' then 'villa'
    when 'chalet' then 'chalet'
    when 'cabin' then 'chalet'
    when 'office' then 'office'
    when 'clinic' then 'office'
    when 'commercial' then 'retail'
    else 'other'
  end;
$$;

create or replace function public.get_or_create_gold_owner_id()
returns uuid
language plpgsql
as $$
declare
  v_owner_id uuid;
begin
  -- Insert-first with a conflict fallback (rather than select-then-insert)
  -- so two properties saved back-to-back can't both miss the row and race
  -- to insert it, which owners.phone's unique index would otherwise reject.
  insert into public.owners (name, phone)
  values ('GOLD Investment Opportunities (In-house)', '+20 106 637 7883')
  on conflict (phone) do nothing
  returning id into v_owner_id;

  if v_owner_id is null then
    select id into v_owner_id from public.owners where phone = '+20 106 637 7883';
  end if;

  return v_owner_id;
end;
$$;

-- Keeps one rental_listings row per rental-type property in sync with its
-- source. Ordinary edits (price, bedrooms, location, unit type, photos)
-- refresh the mirror without touching its status, so an admin's manual
-- "rented" / "inactive" choice on the mirror survives unrelated edits to
-- the source property. Only a genuine property_type transition (into or
-- out of 'rental') changes the mirror's status here -- transitioning out
-- sets it 'inactive' rather than deleting the row, so match history isn't
-- destroyed by a re-categorization.
--
-- This only runs AFTER insert/update, not delete: on delete, the mirror
-- still needs to exist (and its source_property_id still needs to point
-- at the row about to disappear) for a BEFORE trigger to react to it --
-- seeing this run AFTER the row is gone would be too late. See the
-- separate BEFORE DELETE trigger below.
--
-- properties.price for rental-type units is quoted per day (see
-- lib/property-taxonomy.ts priceSuffixLabel); rental_listings.price is
-- monthly, so this multiplies by 30 as an approximate, explicitly-flagged
-- conversion -- good enough for matching, not meant to be exact.
create or replace function public.sync_rental_listing_from_property()
returns trigger
language plpgsql
as $$
declare
  v_mirror_id uuid;
  v_was_rental boolean;
  v_now_rental boolean;
begin
  v_now_rental := (new.property_type = 'rental');
  v_was_rental := (tg_op = 'UPDATE' and old.property_type = 'rental');

  if not v_now_rental then
    if v_was_rental then
      update public.rental_listings set status = 'inactive' where source_property_id = new.id;
    end if;
    return new;
  end if;

  select id into v_mirror_id from public.rental_listings where source_property_id = new.id;

  if v_mirror_id is null then
    insert into public.rental_listings (
      owner_id, property_type, location, price, bedrooms, furnished, available_from, photos, status, source_property_id
    ) values (
      public.get_or_create_gold_owner_id(),
      public.map_unit_type_to_rental_property_type(new.unit_type),
      new.location,
      new.price * 30,
      new.bedrooms,
      null,
      null,
      new.images,
      'active',
      new.id
    )
    returning id into v_mirror_id;
  else
    update public.rental_listings
    set
      property_type = public.map_unit_type_to_rental_property_type(new.unit_type),
      location = new.location,
      price = new.price * 30,
      bedrooms = new.bedrooms,
      photos = new.images,
      status = case when not v_was_rental then 'active' else status end
    where id = v_mirror_id;
  end if;

  perform public.generate_matches_for_listing(v_mirror_id);
  return new;
end;
$$;

drop trigger if exists properties_sync_rental_listing_trigger on public.properties;
create trigger properties_sync_rental_listing_trigger
  after insert or update on public.properties
  for each row execute function public.sync_rental_listing_from_property();

-- BEFORE, not AFTER: this has to run -- and finish clearing
-- source_property_id -- before Postgres's own FK enforcement checks
-- whether the row being deleted is still referenced, and before the row
-- is actually gone. An AFTER trigger here would race that check (and,
-- depending on trigger firing order, could lose it silently).
create or replace function public.deactivate_rental_listing_before_property_delete()
returns trigger
language plpgsql
as $$
begin
  update public.rental_listings
  set status = 'inactive', source_property_id = null
  where source_property_id = old.id;
  return old;
end;
$$;

drop trigger if exists properties_deactivate_rental_listing_trigger on public.properties;
create trigger properties_deactivate_rental_listing_trigger
  before delete on public.properties
  for each row execute function public.deactivate_rental_listing_before_property_delete();

-- Backfill: mirror any rental-type properties that already existed
-- before this trigger was created.
insert into public.rental_listings (
  owner_id, property_type, location, price, bedrooms, furnished, available_from, photos, status, source_property_id
)
select
  public.get_or_create_gold_owner_id(),
  public.map_unit_type_to_rental_property_type(p.unit_type),
  p.location,
  p.price * 30,
  p.bedrooms,
  null,
  null,
  p.images,
  'active',
  p.id
from public.properties p
where p.property_type = 'rental'
on conflict (source_property_id) where source_property_id is not null do update set
  property_type = excluded.property_type,
  location = excluded.location,
  price = excluded.price,
  bedrooms = excluded.bedrooms,
  photos = excluded.photos;

-- The backfill above is a bulk insert, so it doesn't go through the
-- properties trigger and never calls generate_matches_for_listing.
-- Run it explicitly for every mirror so this backfill also catches any
-- requests that were already open before it ran.
do $$
declare
  r record;
begin
  for r in select id from public.rental_listings where source_property_id is not null loop
    perform public.generate_matches_for_listing(r.id);
  end loop;
end;
$$;


-- ============================================================
-- ============================================================
-- Neighbourhood directory (migrations 002, 004 and 005, in that order)
-- ============================================================
-- ============================================================
-- Kept here so a project set up from this file alone -- staging, or a rebuild
-- after losing the database -- matches production. Every statement is
-- idempotent, so running this whole file on a project that already had the
-- migrations applied changes nothing. When a new migration lands, add it here
-- too.
--
-- Per-compound places in two tiers. 'public' places are numbers anyone could
-- look up, and are also served by the open /api/compounds/[slug]/places
-- endpoint. 'vetted' ("needs code" in the admin) places are GOLD's own people
-- and compound-specific contacts: only sent to a phone holding a live stay code,
-- and removed from it when the code ends. Nothing in the app shows a compound
-- until a code is redeemed.

-- ---------- 002_neighbourhood_directory.sql ----------

-- ============================================================
-- compounds
-- ============================================================
create table if not exists public.compounds (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name_en text not null,
  name_ar text not null,
  location text not null,
  -- Listing names that belong to this compound, e.g. {'Hacienda bay','Hacienda Bay'}.
  -- The site owns this mapping explicitly so the web and the iOS app don't each
  -- parse listing names independently and drift apart.
  match_names text[] not null default '{}',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  -- The compound's pin (006_compound_pins.sql). The app matches the phone's
  -- location against these on the phone; the location never reaches the server.
  lat double precision,
  lng double precision,
  radius_km double precision not null default 3,
  -- 'auto' when the site found it on OpenStreetMap, 'staff' when fixed by hand.
  pin_source text,
  constraint compounds_pin_source_values check (pin_source is null or pin_source in ('auto', 'staff')),
  constraint compounds_pin_complete check ((lat is null) = (lng is null)),
  constraint compounds_pin_range check (lat is null or (lat between -90 and 90 and lng between -180 and 180)),
  constraint compounds_radius_range check (radius_km > 0 and radius_km <= 50)
);
create index if not exists compounds_slug_idx on public.compounds (slug);

-- ============================================================
-- places
-- ============================================================
create table if not exists public.places (
  id uuid primary key default gen_random_uuid(),
  compound_id uuid not null references public.compounds (id) on delete cascade,
  category text not null,
  name_en text not null,
  name_ar text not null default '',
  phone text,
  whatsapp text,
  address text,
  lat numeric,
  lng numeric,
  -- Tier is about privacy, not visibility: the app shows a compound's places
  -- only after a code is redeemed, whatever the tier. 'public' is numbers anyone
  -- could look up, and is also served by the open places endpoint. 'vetted'
  -- ("needs code" in the admin) is GOLD's own people and compound-specific
  -- contacts, only ever returned by /api/unlock and /api/entitlements.
  tier text not null default 'public' check (tier in ('public', 'vetted')),
  notes_en text not null default '',
  notes_ar text not null default '',
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists places_compound_idx on public.places (compound_id);
create index if not exists places_tier_idx on public.places (compound_id, tier, active);

-- ============================================================
-- compound_codes
-- ============================================================
create table if not exists public.compound_codes (
  id uuid primary key default gen_random_uuid(),
  compound_id uuid not null references public.compounds (id) on delete cascade,
  code text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  rotated_at timestamptz
);
-- Rotating issues a new code and deactivates the old one for NEW redemptions;
-- devices that already redeemed keep access via their existing redemption row.
-- A guest mid-stay must not lose the plumber's number because staff tidied up.
create index if not exists compound_codes_lookup_idx on public.compound_codes (code) where active;

-- ============================================================
-- redemptions
-- ============================================================
create table if not exists public.redemptions (
  id uuid primary key default gen_random_uuid(),
  code_id uuid not null references public.compound_codes (id) on delete cascade,
  -- Random UUID generated by the app and kept in the Keychain. Not a name, phone,
  -- or advertising id -- it exists only to count usage and revoke an over-shared code.
  device_id text not null,
  redeemed_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (code_id, device_id)
);
create index if not exists redemptions_code_idx on public.redemptions (code_id);

-- ============================================================
-- Row level security
-- ============================================================
-- Same posture as public.properties: every read goes through the server-side
-- service role, so RLS stays enabled with no public policies. None of these
-- tables is reachable from a browser or a mobile binary using the anon key.
alter table public.compounds enable row level security;
alter table public.places enable row level security;
alter table public.compound_codes enable row level security;
alter table public.redemptions enable row level security;

-- ---------- 004_code_labels_and_expiry.sql ----------
-- Per-stay codes: many live codes per compound, each with an owner and an end date.

-- Who the code was issued to. Free text on purpose: staff write "Ahmed, unit 12"
-- or "Owners", and nothing downstream parses it.
alter table public.compound_codes add column if not exists label text not null default '';

-- Null means no expiry -- an owners' or staff code that stays live until revoked.
-- A timestamp means the code stops being redeemable at that moment, and devices
-- that already redeemed it lose access the next time they can reach the server.
alter table public.compound_codes add column if not exists expires_at timestamptz;

-- Listing a compound's live codes is now the common read, so index for it. The
-- existing partial index on (code) where active still serves redemption.
create index if not exists compound_codes_compound_active_idx
  on public.compound_codes (compound_id, active);

-- Entitlement checks join redemptions to codes by device. This is the hot path on
-- every app launch, so it gets its own index.
create index if not exists redemptions_device_idx on public.redemptions (device_id);

-- ---------- 003_rate_limit_buckets.sql, as amended by 005_rate_limit_hardening.sql ----------
-- Durable rate limiting for /api/unlock, /api/entitlements and admin login.
-- lib/rate-limit.ts counts in process memory, which resets on every deploy and
-- restart; for the endpoint guarding the code space that is the same as not
-- counting. The 005 versions of the functions are the ones to have: refusals
-- do not write, the service role is the only caller, and a correct code can be
-- given its attempt back.

-- ============================================================
-- buckets (as in 003)
-- ============================================================
create table if not exists public.rate_limit_buckets (
  -- Namespaced by caller, e.g. 'unlock:ip:1.2.3.4' or 'unlock:device:<uuid>'.
  key text primary key,
  count integer not null default 0,
  reset_at timestamptz not null
);
create index if not exists rate_limit_buckets_reset_idx on public.rate_limit_buckets (reset_at);
alter table public.rate_limit_buckets enable row level security;

-- RLS with no policies already hides the table from anon and authenticated.
-- Revoking the grants too means a policy added by mistake later still exposes nothing.
revoke all on table public.rate_limit_buckets from anon, authenticated;

-- ============================================================
-- consume_rate_limit (same signature and result as 003)
-- ============================================================
create or replace function public.consume_rate_limit(
  p_key text,
  p_max integer,
  p_window_seconds integer
)
returns table (allowed boolean, retry_after_seconds integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  bucket public.rate_limit_buckets%rowtype;
begin
  -- One statement still does the read, the window roll and the increment, so
  -- two requests arriving together cannot both read the same count.
  --
  -- The WHERE on the update is the change from 003: a key already past its
  -- limit inside a live window is left alone. Its count stops at p_max + 1
  -- (enough to say "refused") and a refused request costs a read, not a write.
  insert into public.rate_limit_buckets as b (key, count, reset_at)
  values (p_key, 1, now() + make_interval(secs => p_window_seconds))
  on conflict (key) do update
    set
      -- An expired window starts over at 1 rather than continuing to climb.
      count = case when b.reset_at <= now() then 1 else b.count + 1 end,
      reset_at = case
        when b.reset_at <= now() then now() + make_interval(secs => p_window_seconds)
        else b.reset_at
      end
    where b.reset_at <= now() or b.count <= p_max
  returning * into bucket;

  if not found then
    -- Nothing was written because the key is already over its limit.
    select * into bucket from public.rate_limit_buckets where key = p_key;
    return query
      select false, greatest(1, ceil(extract(epoch from (coalesce(bucket.reset_at, now()) - now()))))::integer;
    return;
  end if;

  -- Rows are keyed by IP and device id, so the table would otherwise grow one
  -- row per caller forever. Sweeping on ~1% of calls keeps it bounded without a
  -- scheduled job. Any expired row can go: the next call for its key starts a
  -- fresh window at 1 either way.
  if random() < 0.01 then
    delete from public.rate_limit_buckets where reset_at < now();
  end if;

  if bucket.count > p_max then
    return query
      select false, greatest(1, ceil(extract(epoch from (bucket.reset_at - now()))))::integer;
  else
    return query select true, 0;
  end if;
end;
$$;

-- ============================================================
-- refund_rate_limit
-- ============================================================
-- Gives back one attempt that consume_rate_limit allowed. /api/unlock calls it
-- when the code was right, so only wrong codes spend the per-IP budget that a
-- whole compound's Wi-Fi shares. Never goes below 0, and does nothing to an
-- expired window (the next call starts fresh anyway).
create or replace function public.refund_rate_limit(p_key text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.rate_limit_buckets
  set count = count - 1
  where key = p_key and count > 0 and reset_at > now();
$$;

-- ============================================================
-- Who may call them: the server's service role, nobody else
-- ============================================================
revoke all on function public.consume_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, integer, integer) to service_role;

revoke all on function public.refund_rate_limit(text) from public, anon, authenticated;
grant execute on function public.refund_rate_limit(text) to service_role;

-- CHECK after running. Every row must say false except service_role.
-- select r.role,
--        has_function_privilege(r.role, 'public.consume_rate_limit(text,integer,integer)', 'execute') as consume,
--        has_function_privilege(r.role, 'public.refund_rate_limit(text)', 'execute') as refund
-- from (values ('anon'), ('authenticated'), ('service_role')) as r(role);

-- ---------- 007_nda_agreements.sql ----------
create table if not exists public.nda_agreements (
  id uuid primary key default gen_random_uuid(),
  -- The submission it belongs to: exactly one of these is set.
  rental_request_id uuid references public.rental_requests (id) on delete cascade,
  rental_listing_id uuid references public.rental_listings (id) on delete cascade,
  -- The signing link's secret. Random, unguessable, and useless once signed.
  token text not null unique,
  status text not null default 'pending',
  -- lib/nda.ts NDA_VERSION at the time of signing: the exact wording agreed to.
  agreement_version text not null,
  signer_name text not null,
  signer_company text not null default '',
  signer_phone text not null default '',
  signer_email text not null default '',
  -- 'drawn': signed on screen. 'uploaded': a photo or PDF of a signed copy.
  method text,
  -- Path inside the private nda-files bucket.
  file_path text,
  signed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint nda_agreements_one_subject check ((rental_request_id is null) <> (rental_listing_id is null)),
  constraint nda_agreements_status_values check (status in ('pending', 'signed')),
  constraint nda_agreements_method_values check (method is null or method in ('drawn', 'uploaded')),
  constraint nda_agreements_signed_complete check (
    status = 'pending' or (method is not null and file_path is not null and signed_at is not null)
  )
);

create index if not exists nda_agreements_request_idx on public.nda_agreements (rental_request_id);
create index if not exists nda_agreements_listing_idx on public.nda_agreements (rental_listing_id);

-- Same posture as every other table: the server reads and writes with the
-- service role, and nothing is reachable with the public key.
alter table public.nda_agreements enable row level security;

-- Private: signatures and signed documents are never public. The admin opens
-- them through short-lived signed links.
insert into storage.buckets (id, name, public)
values ('nda-files', 'nda-files', false)
on conflict (id) do update set public = false;

-- ---------- 008_property_deletions.sql ----------
create table if not exists public.property_deletions (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null,
  name text not null,
  -- The whole row as it was, photos and created_at included, so a restore
  -- brings it back exactly.
  snapshot jsonb not null,
  deleted_at timestamptz not null default now()
);

create index if not exists property_deletions_deleted_at_idx on public.property_deletions (deleted_at desc);

-- Same posture as every other table: the server reads and writes with the
-- service role, and nothing is reachable with the public key.
alter table public.property_deletions enable row level security;

create or replace function public.record_property_deletion()
returns trigger
language plpgsql
as $$
begin
  insert into public.property_deletions (property_id, name, snapshot)
  values (old.id, old.name, to_jsonb(old));
  return old;
end;
$$;

drop trigger if exists properties_record_deletion_trigger on public.properties;
create trigger properties_record_deletion_trigger
  before delete on public.properties
  for each row execute function public.record_property_deletion();

-- Puts a deleted property back under its old id and date, and drops it from the
-- record. Returns the id, or null when there is no such deletion (already
-- restored). Re-inserting goes through the properties triggers like any save,
-- so a rental comes back into the Rental Desk as well.
create or replace function public.restore_deleted_property(p_deletion_id uuid)
returns uuid
language plpgsql
as $$
declare
  v_snapshot jsonb;
  v_id uuid;
begin
  select snapshot into v_snapshot from public.property_deletions where id = p_deletion_id for update;
  if not found then
    return null;
  end if;

  insert into public.properties
  select * from jsonb_populate_record(null::public.properties, v_snapshot)
  returning id into v_id;

  delete from public.property_deletions where id = p_deletion_id;
  return v_id;
end;
$$;

revoke all on function public.restore_deleted_property(uuid) from public, anon, authenticated;
grant execute on function public.restore_deleted_property(uuid) to service_role;

-- ---------- 009_rental_request_deal_type.sql ----------
alter table public.rental_requests
  add column if not exists deal_type text not null default 'rental'
    check (deal_type in ('rental', 'resale'));

-- Resale requests saved before the column existed.
update public.rental_requests
set deal_type = 'resale',
    notes = nullif(btrim(substr(notes, length('[Resale]') + 1), E' \t\r\n'), '')
where deal_type = 'rental' and notes like '[Resale]%';

create or replace function public.generate_matches_for_request(p_request_id uuid)
returns void
language plpgsql
as $$
declare
  v_request public.rental_requests;
  v_inserted integer;
begin
  select * into v_request from public.rental_requests where id = p_request_id;
  if not found or v_request.deal_type <> 'rental' then
    return;
  end if;

  with scored as (
    select listing.id as listing_id, public.rental_match_score(v_request, listing) as score
    from public.rental_listings listing
    where listing.status = 'active'
      and listing.property_type = v_request.property_type
  )
  insert into public.matches (request_id, listing_id, match_score)
  select v_request.id, listing_id, score
  from scored
  where score > 50
  order by score desc
  on conflict (request_id, listing_id) do nothing;

  get diagnostics v_inserted = row_count;

  if v_inserted > 0 and v_request.status = 'new' then
    update public.rental_requests set status = 'matching' where id = v_request.id;
  end if;
end;
$$;

create or replace function public.generate_matches_for_listing(p_listing_id uuid)
returns void
language plpgsql
as $$
declare
  v_listing public.rental_listings;
begin
  select * into v_listing from public.rental_listings where id = p_listing_id;
  if not found or v_listing.status <> 'active' then
    return;
  end if;

  with scored as (
    select req.id as request_id, public.rental_match_score(req, v_listing) as score
    from public.rental_requests req
    where req.status in ('new', 'matching')
      and req.deal_type = 'rental'
      and req.property_type = v_listing.property_type
  ),
  inserted as (
    insert into public.matches (request_id, listing_id, match_score)
    select request_id, v_listing.id, score
    from scored
    where score > 50
    order by score desc
    on conflict (request_id, listing_id) do nothing
    returning request_id
  )
  update public.rental_requests
  set status = 'matching'
  where id in (select request_id from inserted)
    and status = 'new';
end;
$$;

-- Rentals the old matching paired with resale requests.
delete from public.matches
where request_id in (select id from public.rental_requests where deal_type = 'resale');

update public.rental_requests
set status = 'new'
where deal_type = 'resale' and status = 'matching';

-- CHECK after running: should return one row, 'deal_type'.
-- select column_name from information_schema.columns
-- where table_schema = 'public' and table_name = 'rental_requests' and column_name = 'deal_type';

-- ---------- 010_loft_unit_type.sql ----------
create or replace function public.map_unit_type_to_rental_property_type(p_unit_type text)
returns text
language sql
immutable
as $$
  select case p_unit_type
    when 'apartment' then 'apartment'
    when 'loft' then 'apartment'
    when 'duplex' then 'apartment'
    when 'penthouse' then 'apartment'
    when 'studio' then 'apartment'
    when 'villa' then 'villa'
    when 'townhouse' then 'villa'
    when 'twinhouse' then 'villa'
    when 'chalet' then 'chalet'
    when 'cabin' then 'chalet'
    when 'office' then 'office'
    when 'clinic' then 'office'
    when 'commercial' then 'retail'
    else 'other'
  end;
$$;

-- CHECK after running: should return 'apartment'.
-- select public.map_unit_type_to_rental_property_type('loft');

-- ---------- 011_request_review.sql ----------
-- New rental/resale requests wait for staff to approve or reject them on the
-- Rental Desk before they are matched. Run in the Supabase SQL editor. Safe to
-- re-run. Until it runs, requests start as 'new' and are matched at once.

alter table public.rental_requests drop constraint if exists rental_requests_status_check;
alter table public.rental_requests
  add constraint rental_requests_status_check
    check (status in ('pending_review', 'new', 'matching', 'matches_sent', 'closed', 'expired'));

alter table public.rental_requests alter column status set default 'pending_review';

-- Same as 009, but a request waiting for review is not matched yet. Approving
-- it on the Rental Desk sets it to 'new' and calls this again.
create or replace function public.generate_matches_for_request(p_request_id uuid)
returns void
language plpgsql
as $$
declare
  v_request public.rental_requests;
  v_inserted integer;
begin
  select * into v_request from public.rental_requests where id = p_request_id;
  if not found or v_request.deal_type <> 'rental' or v_request.status = 'pending_review' then
    return;
  end if;

  with scored as (
    select listing.id as listing_id, public.rental_match_score(v_request, listing) as score
    from public.rental_listings listing
    where listing.status = 'active'
      and listing.property_type = v_request.property_type
  )
  insert into public.matches (request_id, listing_id, match_score)
  select v_request.id, listing_id, score
  from scored
  where score > 50
  order by score desc
  on conflict (request_id, listing_id) do nothing;

  get diagnostics v_inserted = row_count;

  if v_inserted > 0 and v_request.status = 'new' then
    update public.rental_requests set status = 'matching' where id = v_request.id;
  end if;
end;
$$;

grant execute on function public.generate_matches_for_request(uuid) to service_role;

-- CHECK after running: should return 'pending_review'::text.
-- select column_default from information_schema.columns
-- where table_schema = 'public' and table_name = 'rental_requests' and column_name = 'status';

-- ---------- 012_listing_and_request_fields.sql ----------
-- Rental Desk: more unit types, a compound name and a code on listings and
-- requests, a description on listings, and resale listings (down payment,
-- remaining amount and total area). Needs 009 and 011 first. Run top to bottom
-- in the Supabase SQL editor. Additive, safe to re-run.
--
-- Until this is run the website still saves listings and requests: the new
-- unit types are saved under the old broad ones, and a request's code, compound
-- and exact type go at the top of its notes. A listing's new details reach
-- staff in the new-listing email only.

-- ---------- Unit types ----------
-- The same unit types as GOLD's own properties, plus Triplex, Retail and Other.
alter table public.rental_listings drop constraint if exists rental_listings_property_type_check;
alter table public.rental_listings
  add constraint rental_listings_property_type_check
    check (property_type in (
      'studio', 'cabin', 'chalet', 'apartment', 'loft', 'duplex', 'triplex', 'penthouse',
      'townhouse', 'twinhouse', 'villa', 'clinic', 'office', 'retail', 'other'
    ));

alter table public.rental_requests drop constraint if exists rental_requests_property_type_check;
alter table public.rental_requests
  add constraint rental_requests_property_type_check
    check (property_type in (
      'studio', 'cabin', 'chalet', 'apartment', 'loft', 'duplex', 'triplex', 'penthouse',
      'townhouse', 'twinhouse', 'villa', 'clinic', 'office', 'retail', 'other'
    ));

-- ---------- New details ----------
alter table public.rental_listings
  add column if not exists deal_type text not null default 'rental'
    check (deal_type in ('rental', 'resale')),
  add column if not exists compound_name text,
  -- The code GOLD agrees with its partner companies. Its format isn't set yet.
  add column if not exists code text,
  add column if not exists description text,
  -- m². Required on the website for a resale, optional for a rental.
  add column if not exists area numeric,
  -- Resale only. `price` holds their sum, the total price.
  add column if not exists down_payment numeric,
  add column if not exists remaining_amount numeric;

alter table public.rental_requests
  add column if not exists compound_name text,
  add column if not exists code text;

-- ---------- Matching ----------
-- The broad group each unit type belongs to. The group's own name (apartment,
-- villa, chalet, office) means "any of these".
create or replace function public.rental_type_family(p_type text)
returns text
language sql
immutable
as $$
  select case
    when p_type in ('apartment', 'studio', 'loft', 'duplex', 'triplex', 'penthouse') then 'apartment'
    when p_type in ('villa', 'townhouse', 'twinhouse') then 'villa'
    when p_type in ('chalet', 'cabin') then 'chalet'
    when p_type in ('office', 'clinic') then 'office'
    else p_type
  end;
$$;

-- Same type, or the same group where one side asked for the group as a whole:
-- an "apartment" request still finds duplexes and studios, as it did before,
-- while a "studio" request finds studios and plain apartments, not penthouses.
create or replace function public.rental_types_match(p_a text, p_b text)
returns boolean
language sql
immutable
as $$
  select p_a = p_b
    or (
      public.rental_type_family(p_a) = public.rental_type_family(p_b)
      and (p_a = public.rental_type_family(p_a) or p_b = public.rental_type_family(p_b))
    );
$$;

-- As before, except that a listing without a bedroom count (website listings
-- now ask for the area instead) gets half credit on bedrooms, like an unknown
-- furnishing, rather than none.
create or replace function public.rental_match_score(
  p_request public.rental_requests,
  p_listing public.rental_listings
) returns integer
language plpgsql
as $$
declare
  budget_score numeric := 1;
  location_score numeric;
  bedrooms_score numeric := 1;
  furnished_score numeric := 1;
  availability_score numeric := 1;
  lo numeric;
  hi numeric;
begin
  if p_request.budget_min is not null or p_request.budget_max is not null then
    lo := coalesce(p_request.budget_min, 0);
    hi := p_request.budget_max;
    if hi is not null and p_listing.price > hi then
      budget_score := case when hi = 0 then 0 else greatest(0, 1 - (p_listing.price - hi) / hi) end;
    elsif p_listing.price < lo then
      budget_score := case when lo = 0 then 0 else greatest(0, 1 - (lo - p_listing.price) / lo) end;
    else
      budget_score := 1;
    end if;
  end if;

  location_score := case when p_request.location = p_listing.location then 1 else 0 end;

  if p_request.bedrooms is not null and p_request.bedrooms > 0 then
    if p_listing.bedrooms is null then
      bedrooms_score := 0.5;
    else
      bedrooms_score := least(1, p_listing.bedrooms::numeric / p_request.bedrooms);
    end if;
  end if;

  if p_request.furnished is not null then
    if p_listing.furnished is null then
      furnished_score := 0.5;
    else
      furnished_score := case when p_request.furnished = p_listing.furnished then 1 else 0 end;
    end if;
  end if;

  if p_request.move_in_date is not null and p_listing.available_from is not null then
    if p_listing.available_from <= p_request.move_in_date then
      availability_score := 1;
    else
      availability_score := greatest(0, 1 - (p_listing.available_from - p_request.move_in_date) / 30.0);
    end if;
  end if;

  return round(
    100 * (
      0.30 * budget_score +
      0.25 * location_score +
      0.20 * bedrooms_score +
      0.15 * furnished_score +
      0.10 * availability_score
    )
  )::integer;
end;
$$;

-- Same as 011, but types are compared by rental_types_match and resale
-- listings are left out.
create or replace function public.generate_matches_for_request(p_request_id uuid)
returns void
language plpgsql
as $$
declare
  v_request public.rental_requests;
  v_inserted integer;
begin
  select * into v_request from public.rental_requests where id = p_request_id;
  if not found or v_request.deal_type <> 'rental' or v_request.status = 'pending_review' then
    return;
  end if;

  with scored as (
    select listing.id as listing_id, public.rental_match_score(v_request, listing) as score
    from public.rental_listings listing
    where listing.status = 'active'
      and listing.deal_type = 'rental'
      and public.rental_types_match(listing.property_type, v_request.property_type)
  )
  insert into public.matches (request_id, listing_id, match_score)
  select v_request.id, listing_id, score
  from scored
  where score > 50
  order by score desc
  on conflict (request_id, listing_id) do nothing;

  get diagnostics v_inserted = row_count;

  if v_inserted > 0 and v_request.status = 'new' then
    update public.rental_requests set status = 'matching' where id = v_request.id;
  end if;
end;
$$;

-- Same as 009, but a resale listing isn't matched with rental requests, and
-- types are compared by rental_types_match.
create or replace function public.generate_matches_for_listing(p_listing_id uuid)
returns void
language plpgsql
as $$
declare
  v_listing public.rental_listings;
begin
  select * into v_listing from public.rental_listings where id = p_listing_id;
  if not found or v_listing.status <> 'active' or v_listing.deal_type <> 'rental' then
    return;
  end if;

  with scored as (
    select req.id as request_id, public.rental_match_score(req, v_listing) as score
    from public.rental_requests req
    where req.status in ('new', 'matching')
      and req.deal_type = 'rental'
      and public.rental_types_match(v_listing.property_type, req.property_type)
  ),
  inserted as (
    insert into public.matches (request_id, listing_id, match_score)
    select request_id, v_listing.id, score
    from scored
    where score > 50
    order by score desc
    on conflict (request_id, listing_id) do nothing
    returning request_id
  )
  update public.rental_requests
  set status = 'matching'
  where id in (select request_id from inserted)
    and status = 'new';
end;
$$;

grant execute on function public.generate_matches_for_request(uuid) to service_role;

-- ---------- GOLD's own rentals ----------
-- Copied into the Rental Desk under their own unit type now that it has them
-- all (Commercial is Retail there), and with their area.
create or replace function public.map_unit_type_to_rental_property_type(p_unit_type text)
returns text
language sql
immutable
as $$
  select case
    when p_unit_type in (
      'studio', 'cabin', 'chalet', 'apartment', 'loft', 'duplex', 'triplex', 'penthouse',
      'townhouse', 'twinhouse', 'villa', 'clinic', 'office'
    ) then p_unit_type
    when p_unit_type = 'commercial' then 'retail'
    else 'other'
  end;
$$;

-- Same as schema.sql, plus the area.
create or replace function public.sync_rental_listing_from_property()
returns trigger
language plpgsql
as $$
declare
  v_mirror_id uuid;
  v_was_rental boolean;
  v_now_rental boolean;
begin
  v_now_rental := (new.property_type = 'rental');
  v_was_rental := (tg_op = 'UPDATE' and old.property_type = 'rental');

  if not v_now_rental then
    if v_was_rental then
      update public.rental_listings set status = 'inactive' where source_property_id = new.id;
    end if;
    return new;
  end if;

  select id into v_mirror_id from public.rental_listings where source_property_id = new.id;

  if v_mirror_id is null then
    insert into public.rental_listings (
      owner_id, property_type, location, price, bedrooms, area, furnished, available_from, photos, status, source_property_id
    ) values (
      public.get_or_create_gold_owner_id(),
      public.map_unit_type_to_rental_property_type(new.unit_type),
      new.location,
      new.price * 30,
      new.bedrooms,
      nullif(new.area, 0),
      null,
      null,
      new.images,
      'active',
      new.id
    )
    returning id into v_mirror_id;
  else
    update public.rental_listings
    set
      property_type = public.map_unit_type_to_rental_property_type(new.unit_type),
      location = new.location,
      price = new.price * 30,
      bedrooms = new.bedrooms,
      area = nullif(new.area, 0),
      photos = new.images,
      status = case when not v_was_rental then 'active' else status end
    where id = v_mirror_id;
  end if;

  perform public.generate_matches_for_listing(v_mirror_id);
  return new;
end;
$$;

-- The copies that already exist, brought up to date. This changes no status,
-- so it doesn't rerun matching; existing matches stay as they are.
update public.rental_listings listing
set property_type = public.map_unit_type_to_rental_property_type(p.unit_type),
    area = nullif(p.area, 0)
from public.properties p
where listing.source_property_id = p.id;

-- CHECK after running: should return 9 rows (7 on rental_listings, 2 on rental_requests).
-- select table_name, column_name from information_schema.columns
-- where table_schema = 'public'
--   and table_name in ('rental_listings', 'rental_requests')
--   and column_name in ('deal_type', 'compound_name', 'code', 'description', 'area', 'down_payment', 'remaining_amount')
--   and not (table_name = 'rental_requests' and column_name = 'deal_type');

-- ---------- 013_match_chats.sql ----------
-- Owner–broker chat. Run in the Supabase SQL editor. Additive, safe to re-run,
-- and independent of 012. Until it runs, the Rental Desk works as before and
-- shows no chats.
--
-- A match gets one chat when staff mark it sent. The owner and the broker each
-- get their own private link (a random token), so the chat page knows who is
-- writing without an account, and neither ever sees the other's phone or email.
-- Staff read every chat on the Rental Desk and can write in as GOLD.

create table if not exists public.match_chats (
  id uuid primary key default gen_random_uuid(),
  -- One chat per match; it goes when the match goes (deleting a request or listing).
  match_id uuid not null unique references public.matches (id) on delete cascade,
  -- Each side's link secret. Random and unguessable.
  owner_token text not null unique,
  broker_token text not null unique,
  status text not null default 'open',
  -- Last time each side had the chat open: no email while they are on it.
  owner_seen_at timestamptz,
  broker_seen_at timestamptz,
  staff_seen_at timestamptz,
  -- Last time each side was emailed about a new message: at most one per 15 minutes.
  owner_notified_at timestamptz,
  broker_notified_at timestamptz,
  created_at timestamptz not null default now(),
  constraint match_chats_status_values check (status in ('open', 'closed'))
);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.match_chats (id) on delete cascade,
  -- 'staff' is GOLD writing from the Rental Desk.
  sender text not null,
  body text not null,
  created_at timestamptz not null default now(),
  constraint chat_messages_sender_values check (sender in ('owner', 'broker', 'staff')),
  constraint chat_messages_body_length check (char_length(body) between 1 and 2000)
);

create index if not exists chat_messages_chat_idx on public.chat_messages (chat_id, created_at);

-- Same posture as every other table: the server reads and writes with the
-- service role, and nothing is reachable with the public key.
alter table public.match_chats enable row level security;
alter table public.chat_messages enable row level security;

-- CHECK after running: should return 2.
-- select count(*) from information_schema.tables
-- where table_schema = 'public' and table_name in ('match_chats', 'chat_messages');
