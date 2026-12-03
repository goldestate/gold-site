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
