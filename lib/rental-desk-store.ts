import { supabase } from './supabase';
import { deletePhotos } from './file-storage';
import { removeNdaFilesFor } from './nda-store';
import { postgresErrorCode } from './directory-store';
import type { FollowUpAudience, FollowUpSubject } from './follow-up-emails';
import type { LocationValue } from './property-taxonomy';
import {
  preMigrationRentalPropertyType,
  rentalPropertyTypeLabel,
  type DealTypeValue,
  type RentalListingStatusValue,
  type RentalPeriodValue,
  type RentalPropertyTypeValue
} from './rental-taxonomy';

export type BrokerInput = {
  name: string;
  phone: string;
  company?: string;
  whatsapp?: string;
  email?: string;
};

export type Broker = {
  id: string;
  name: string;
  company: string | null;
  phone: string;
  whatsapp: string | null;
  email: string | null;
  status: 'guest' | 'registered' | 'verified';
  createdAt: string;
};

type BrokerRow = {
  id: string;
  name: string;
  company: string | null;
  phone: string;
  whatsapp: string | null;
  email: string | null;
  status: string;
  created_at: string;
};

function rowToBroker(row: BrokerRow): Broker {
  return {
    id: row.id,
    name: row.name,
    company: row.company,
    phone: row.phone,
    whatsapp: row.whatsapp,
    email: row.email,
    status: row.status === 'registered' || row.status === 'verified' ? row.status : 'guest',
    createdAt: row.created_at
  };
}

/** Guest brokers submit requests without registering, so repeat submissions are matched by phone number. */
export async function upsertBrokerByPhone(input: BrokerInput): Promise<Broker> {
  const { data, error } = await supabase
    .from('brokers')
    .upsert(
      {
        phone: input.phone,
        name: input.name,
        company: input.company?.trim() || null,
        whatsapp: input.whatsapp?.trim() || null,
        email: input.email?.trim() || null
      },
      { onConflict: 'phone' }
    )
    .select('*')
    .single();
  if (error) throw error;
  return rowToBroker(data as BrokerRow);
}

export type RentalRequestInput = {
  /** Left out by the app, whose form only sends rentals. */
  dealType?: DealTypeValue;
  propertyType: RentalPropertyTypeValue;
  location: LocationValue;
  budgetMin?: number;
  budgetMax?: number;
  bedrooms?: number;
  furnished?: boolean;
  moveInDate?: string;
  rentalPeriod?: RentalPeriodValue;
  notes?: string;
  /** Left out by the app, which doesn't ask for them yet. */
  compoundName?: string;
  code?: string;
};

export type RentalRequest = {
  id: string;
  brokerId: string;
  dealType: DealTypeValue;
  propertyType: RentalPropertyTypeValue;
  location: LocationValue;
  budgetMin: number | null;
  budgetMax: number | null;
  bedrooms: number | null;
  furnished: boolean | null;
  moveInDate: string | null;
  rentalPeriod: RentalPeriodValue | null;
  notes: string | null;
  compoundName: string | null;
  code: string | null;
  status: string;
  referenceCode: string;
  createdAt: string;
};

type RentalRequestRow = {
  id: string;
  broker_id: string;
  /** Absent until migration 009 is run. */
  deal_type?: string | null;
  property_type: string;
  location: string;
  budget_min: number | null;
  budget_max: number | null;
  bedrooms: number | null;
  furnished: boolean | null;
  move_in_date: string | null;
  rental_period: string | null;
  notes: string | null;
  /** Absent until migration 012 is run. */
  compound_name?: string | null;
  code?: string | null;
  status: string;
  reference_code: string;
  created_at: string;
};

/**
 * Until migration 009 adds the deal_type column, a resale request is saved with
 * this line at the top of its notes, so it still reaches the team marked as one.
 * Reading a request takes either as resale and leaves the line out of the notes.
 */
const RESALE_NOTE = '[Resale]';

/** Whether an insert failed only because migration 009 hasn't added deal_type yet. */
function isMissingDealTypeColumn(error: unknown): boolean {
  const code = postgresErrorCode(error);
  if (code !== 'PGRST204' && code !== '42703') return false;
  return /\bdeal_type\b/.test(String((error as { message?: unknown } | null)?.message ?? ''));
}

/**
 * Whether a save failed only because migration 012 hasn't run yet: one of the
 * columns it adds is missing, or the unit type is one it adds.
 */
function isBeforeMigration012(error: unknown, columns: readonly string[]): boolean {
  const code = postgresErrorCode(error);
  const message = String((error as { message?: unknown } | null)?.message ?? '');
  if (code === 'PGRST204' || code === '42703') {
    return columns.some((column) => new RegExp(`\\b${column}\\b`).test(message));
  }
  return code === '23514' && /property_type/.test(message);
}

const REQUEST_COLUMNS_FROM_012 = ['compound_name', 'code'] as const;
const LISTING_COLUMNS_FROM_012 = [
  'deal_type',
  'compound_name',
  'code',
  'description',
  'area',
  'down_payment',
  'remaining_amount'
] as const;

function rowToRentalRequest(row: RentalRequestRow): RentalRequest {
  const notes = row.notes ?? '';
  const marked = notes.startsWith(RESALE_NOTE);
  return {
    id: row.id,
    brokerId: row.broker_id,
    dealType: row.deal_type === 'resale' || marked ? 'resale' : 'rental',
    propertyType: row.property_type as RentalPropertyTypeValue,
    location: row.location as LocationValue,
    budgetMin: row.budget_min,
    budgetMax: row.budget_max,
    bedrooms: row.bedrooms,
    furnished: row.furnished,
    moveInDate: row.move_in_date,
    rentalPeriod: row.rental_period as RentalPeriodValue | null,
    notes: marked ? notes.slice(RESALE_NOTE.length).trim() || null : row.notes,
    compoundName: row.compound_name ?? null,
    code: row.code ?? null,
    status: row.status,
    referenceCode: row.reference_code,
    createdAt: row.created_at
  };
}

export async function createRentalRequest(brokerId: string, input: RentalRequestInput): Promise<RentalRequest> {
  const resale = input.dealType === 'resale';
  const notes = input.notes?.trim() || null;
  const compoundName = input.compoundName?.trim() || null;
  const code = input.code?.trim() || null;
  const shared = {
    broker_id: brokerId,
    location: input.location,
    budget_min: input.budgetMin ?? null,
    budget_max: input.budgetMax ?? null,
    bedrooms: input.bedrooms ?? null,
    // Furnishing, move-in date and rental period belong to a rental.
    furnished: resale ? null : input.furnished ?? null,
    move_in_date: resale ? null : input.moveInDate || null,
    rental_period: resale ? null : input.rentalPeriod ?? null
  };
  const row = { ...shared, property_type: input.propertyType, compound_name: compoundName, code, notes };

  // Before migration 012: the type it belongs to, with the exact type, the code
  // and the compound at the top of the notes, so staff still see them.
  const oldType = preMigrationRentalPropertyType(input.propertyType);
  const kept = [
    oldType !== input.propertyType ? `Type: ${rentalPropertyTypeLabel(input.propertyType, 'en')}` : null,
    code ? `Code: ${code}` : null,
    compoundName ? `Compound: ${compoundName}` : null,
    notes
  ].filter((line): line is string => Boolean(line));
  const rowBefore012 = { ...shared, property_type: oldType, notes: kept.join('\n') || null };

  // A rental leaves deal_type to the column's default, so it saves the same
  // with or without migration 009.
  for (const columns of [row, rowBefore012] as Record<string, unknown>[]) {
    const saved = await supabase
      .from('rental_requests')
      .insert(resale ? { ...columns, deal_type: 'resale' } : columns)
      .select('*')
      .single();
    if (!saved.error) return rowToRentalRequest(saved.data as RentalRequestRow);
    if (resale && isMissingDealTypeColumn(saved.error)) return saveResaleWithoutDealType(rowBefore012);
    if (columns === row && isBeforeMigration012(saved.error, REQUEST_COLUMNS_FROM_012)) continue;
    throw saved.error;
  }
  throw new Error('Could not save the request.');
}

/** A resale request on a database without migration 009: marked in its notes instead. */
async function saveResaleWithoutDealType(row: { notes: string | null } & Record<string, unknown>): Promise<RentalRequest> {
  const { data, error } = await supabase
    .from('rental_requests')
    .insert({ ...row, notes: row.notes ? `${RESALE_NOTE}\n${row.notes}` : RESALE_NOTE })
    .select('*')
    .single();
  if (error) throw error;
  const request = data as RentalRequestRow;

  // Without migration 009 the matching trigger has just paired it with rentals,
  // which a buyer has no use for. Best effort: the request itself is saved.
  const { error: matchesError } = await supabase.from('matches').delete().eq('request_id', request.id);
  if (matchesError) console.error('Could not clear the resale request’s rental matches', matchesError);
  else await supabase.from('rental_requests').update({ status: 'new' }).eq('id', request.id).eq('status', 'matching');
  return rowToRentalRequest(request);
}

export type OwnerInput = {
  name: string;
  phone: string;
  whatsapp?: string;
  email?: string;
};

export type Owner = {
  id: string;
  name: string;
  phone: string;
  whatsapp: string | null;
  email: string | null;
  createdAt: string;
};

type OwnerRow = {
  id: string;
  name: string;
  phone: string;
  whatsapp: string | null;
  email: string | null;
  created_at: string;
};

function rowToOwner(row: OwnerRow): Owner {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    whatsapp: row.whatsapp,
    email: row.email,
    createdAt: row.created_at
  };
}

/** Owners list rentals without registering, so repeat submissions are matched by phone number. */
export async function upsertOwnerByPhone(input: OwnerInput): Promise<Owner> {
  const { data, error } = await supabase
    .from('owners')
    .upsert(
      {
        phone: input.phone,
        name: input.name,
        whatsapp: input.whatsapp?.trim() || null,
        email: input.email?.trim() || null
      },
      { onConflict: 'phone' }
    )
    .select('*')
    .single();
  if (error) throw error;
  return rowToOwner(data as OwnerRow);
}

export type RentalListingInput = {
  /** Left out by the app, whose form only lists rentals. */
  dealType?: DealTypeValue;
  propertyType: RentalPropertyTypeValue;
  location: LocationValue;
  /** A resale's total price: its down payment plus the remaining amount. */
  price: number;
  bedrooms?: number;
  furnished?: boolean;
  availableFrom?: string;
  photos: string[];
  // Left out by the app, which doesn't ask for them yet.
  compoundName?: string;
  code?: string;
  description?: string;
  area?: number;
  downPayment?: number;
  remainingAmount?: number;
};

export type RentalListing = {
  id: string;
  ownerId: string;
  dealType: DealTypeValue;
  propertyType: RentalPropertyTypeValue;
  location: LocationValue;
  price: number;
  bedrooms: number | null;
  furnished: boolean | null;
  availableFrom: string | null;
  photos: string[];
  compoundName: string | null;
  code: string | null;
  description: string | null;
  /** m². */
  area: number | null;
  downPayment: number | null;
  remainingAmount: number | null;
  status: string;
  /** Set when this listing is a mirror of one of GOLD's own units in `properties`, not a third-party submission. */
  sourcePropertyId: string | null;
  createdAt: string;
};

type RentalListingRow = {
  id: string;
  owner_id: string;
  property_type: string;
  location: string;
  price: number;
  bedrooms: number | null;
  furnished: boolean | null;
  available_from: string | null;
  photos: unknown;
  status: string;
  source_property_id: string | null;
  created_at: string;
  /** Absent until migration 012 is run. */
  deal_type?: string | null;
  compound_name?: string | null;
  code?: string | null;
  description?: string | null;
  area?: number | null;
  down_payment?: number | null;
  remaining_amount?: number | null;
};

function rowToRentalListing(row: RentalListingRow): RentalListing {
  return {
    id: row.id,
    ownerId: row.owner_id,
    dealType: row.deal_type === 'resale' ? 'resale' : 'rental',
    propertyType: row.property_type as RentalPropertyTypeValue,
    location: row.location as LocationValue,
    price: row.price,
    bedrooms: row.bedrooms,
    furnished: row.furnished,
    availableFrom: row.available_from,
    photos: Array.isArray(row.photos) ? row.photos.filter((item): item is string => typeof item === 'string') : [],
    compoundName: row.compound_name ?? null,
    code: row.code ?? null,
    description: row.description ?? null,
    area: row.area ?? null,
    downPayment: row.down_payment ?? null,
    remainingAmount: row.remaining_amount ?? null,
    status: row.status,
    sourcePropertyId: row.source_property_id,
    createdAt: row.created_at
  };
}

export async function createRentalListing(ownerId: string, input: RentalListingInput): Promise<RentalListing> {
  const resale = input.dealType === 'resale';
  const shared = {
    owner_id: ownerId,
    location: input.location,
    price: input.price,
    bedrooms: input.bedrooms ?? null,
    // Furnishing and the date it's free belong to a rental.
    furnished: resale ? null : input.furnished ?? null,
    available_from: resale ? null : input.availableFrom || null,
    photos: input.photos
  };
  const row = {
    ...shared,
    property_type: input.propertyType,
    deal_type: resale ? 'resale' : 'rental',
    compound_name: input.compoundName?.trim() || null,
    code: input.code?.trim() || null,
    description: input.description?.trim() || null,
    area: input.area ?? null,
    down_payment: resale ? input.downPayment ?? null : null,
    remaining_amount: resale ? input.remainingAmount ?? null : null
  };

  const saved = await supabase.from('rental_listings').insert(row).select('*').single();
  if (!saved.error) return rowToRentalListing(saved.data as RentalListingRow);
  if (!isBeforeMigration012(saved.error, LISTING_COLUMNS_FROM_012)) throw saved.error;

  // Before migration 012 a listing has nowhere to keep its new details: it is
  // saved with the type it belongs to, and the staff email carries the rest.
  const { data, error } = await supabase
    .from('rental_listings')
    .insert({ ...shared, property_type: preMigrationRentalPropertyType(input.propertyType) })
    .select('*')
    .single();
  if (error) throw error;
  return rowToRentalListing(data as RentalListingRow);
}

// ---------------------------------------------------------------------------
// Admin (Phase 4): reading requests/listings with their contact info attached,
// and the two admin actions (approve/change a listing's status, mark a match
// as sent to the broker).
// ---------------------------------------------------------------------------

export type RentalRequestWithBroker = RentalRequest & {
  broker: { name: string; phone: string; company: string | null; email: string | null };
};

type RentalRequestRowWithBroker = RentalRequestRow & {
  brokers: { name: string; phone: string; company: string | null; email: string | null } | null;
};

export async function listRentalRequests(): Promise<RentalRequestWithBroker[]> {
  const { data, error } = await supabase
    .from('rental_requests')
    .select('*, brokers(name, phone, company, email)')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data as RentalRequestRowWithBroker[]).map((row) => ({
    ...rowToRentalRequest(row),
    broker: {
      name: row.brokers?.name ?? 'Unknown',
      phone: row.brokers?.phone ?? '',
      company: row.brokers?.company ?? null,
      email: row.brokers?.email ?? null
    }
  }));
}

export type RentalListingWithOwner = RentalListing & {
  owner: { name: string; phone: string; email: string | null };
};

type RentalListingRowWithOwner = RentalListingRow & {
  owners: { name: string; phone: string; email: string | null } | null;
};

export async function listRentalListings(): Promise<RentalListingWithOwner[]> {
  const { data, error } = await supabase
    .from('rental_listings')
    .select('*, owners(name, phone, email)')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data as RentalListingRowWithOwner[]).map((row) => ({
    ...rowToRentalListing(row),
    owner: {
      name: row.owners?.name ?? 'Unknown',
      phone: row.owners?.phone ?? '',
      email: row.owners?.email ?? null
    }
  }));
}

export async function updateRentalListingStatus(
  id: string,
  status: RentalListingStatusValue
): Promise<RentalListing | null> {
  const { data, error } = await supabase
    .from('rental_listings')
    .update({ status })
    .eq('id', id)
    .select('*')
    .maybeSingle();
  if (error) throw error;
  return data ? rowToRentalListing(data as RentalListingRow) : null;
}

/**
 * Staff approve or reject a request that is waiting for review (migration 011
 * makes new requests wait). Approving opens it and pairs it with the active
 * listings; rejecting closes it. Null when there is no such request waiting.
 */
export async function reviewRentalRequest(id: string, decision: 'approve' | 'reject'): Promise<RentalRequest | null> {
  const { data, error } = await supabase
    .from('rental_requests')
    .update({ status: decision === 'approve' ? 'new' : 'closed' })
    .eq('id', id)
    .eq('status', 'pending_review')
    .select('*')
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  if (decision === 'approve') {
    const { error: matchError } = await supabase.rpc('generate_matches_for_request', { p_request_id: id });
    if (matchError) console.error('Approved request, but matching it failed', matchError);
  }
  return rowToRentalRequest(data as RentalRequestRow);
}

export type Match = {
  id: string;
  requestId: string;
  listingId: string;
  matchScore: number;
  sentToBroker: boolean;
  sentAt: string | null;
  brokerResponse: string | null;
  createdAt: string;
};

type MatchRow = {
  id: string;
  request_id: string;
  listing_id: string;
  match_score: number;
  sent_to_broker: boolean;
  sent_at: string | null;
  broker_response: string | null;
  created_at: string;
};

function rowToMatch(row: MatchRow): Match {
  return {
    id: row.id,
    requestId: row.request_id,
    listingId: row.listing_id,
    matchScore: row.match_score,
    sentToBroker: row.sent_to_broker,
    sentAt: row.sent_at,
    brokerResponse: row.broker_response,
    createdAt: row.created_at
  };
}

export type MatchWithListing = Match & { listing: RentalListingWithOwner };

type MatchRowWithListing = MatchRow & { rental_listings: RentalListingRowWithOwner };

/** All matches, newest listing data attached, best score first — the page groups these by request. */
export async function listMatchesWithListings(): Promise<MatchWithListing[]> {
  const { data, error } = await supabase
    .from('matches')
    .select('*, rental_listings(*, owners(name, phone, email))')
    .order('match_score', { ascending: false });
  if (error) throw error;
  return (data as MatchRowWithListing[]).map((row) => ({
    ...rowToMatch(row),
    listing: {
      ...rowToRentalListing(row.rental_listings),
      owner: {
        name: row.rental_listings.owners?.name ?? 'Unknown',
        phone: row.rental_listings.owners?.phone ?? '',
        email: row.rental_listings.owners?.email ?? null
      }
    }
  }));
}

export type MatchSentResult = {
  match: Match;
  brokerName: string;
  brokerPhone: string;
  brokerWhatsapp: string | null;
  referenceCode: string;
};

type MatchRowWithRequest = MatchRow & {
  rental_requests:
    | {
        id: string;
        status: string;
        reference_code: string;
        brokers: { name: string; phone: string; whatsapp: string | null } | null;
      }
    | null;
};

/** Marks a match sent and, if its request was just waiting on this, bumps the request to 'matches_sent'. */
export async function markMatchSent(id: string): Promise<MatchSentResult | null> {
  const { data, error } = await supabase
    .from('matches')
    .update({ sent_to_broker: true, sent_at: new Date().toISOString() })
    .eq('id', id)
    .select('*, rental_requests(id, status, reference_code, brokers(name, phone, whatsapp))')
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const row = data as MatchRowWithRequest;
  const request = row.rental_requests;

  if (request && request.status === 'matching') {
    await supabase.from('rental_requests').update({ status: 'matches_sent' }).eq('id', request.id).eq('status', 'matching');
  }

  return {
    match: rowToMatch(row),
    brokerName: request?.brokers?.name ?? 'Unknown',
    brokerPhone: request?.brokers?.phone ?? '',
    brokerWhatsapp: request?.brokers?.whatsapp ?? null,
    referenceCode: request?.reference_code ?? ''
  };
}

/**
 * Deletes a request for good: its matches first, since they point at it, then
 * the request itself, which takes its agreement rows with it. False when there
 * was no such request.
 */
export async function deleteRentalRequest(id: string): Promise<boolean> {
  const { error: matchesError } = await supabase.from('matches').delete().eq('request_id', id);
  if (matchesError) throw matchesError;
  const { data, error } = await supabase.from('rental_requests').delete().eq('id', id).select('id');
  if (error) throw error;
  return (data ?? []).length > 0;
}

export type DeleteListingResult = 'deleted' | 'not-found' | 'in-house';

/**
 * Deletes an owner's listing for good: its agreement files and matches first,
 * then the listing, which takes its agreement rows with it, then its photos.
 * An in-house listing is a copy of a property and comes back with that
 * property's next save, so it is refused: it's changed in Properties instead.
 */
export async function deleteRentalListing(id: string): Promise<DeleteListingResult> {
  const { data: row, error: readError } = await supabase
    .from('rental_listings')
    .select('id, source_property_id, photos')
    .eq('id', id)
    .maybeSingle();
  if (readError) throw readError;
  if (!row) return 'not-found';
  const listing = row as { id: string; source_property_id: string | null; photos: unknown };
  if (listing.source_property_id) return 'in-house';

  await removeNdaFilesFor({ rentalListingId: id });
  const { error: matchesError } = await supabase.from('matches').delete().eq('listing_id', id);
  if (matchesError) throw matchesError;
  const { data, error } = await supabase.from('rental_listings').delete().eq('id', id).select('id');
  if (error) throw error;
  if ((data ?? []).length === 0) return 'not-found';

  await removeListingPhotos(Array.isArray(listing.photos) ? listing.photos : []);
  return 'deleted';
}

/**
 * Best effort: a photo left behind costs a little storage, never a failed
 * delete. Only uploads to the owners' photo folder go: an in-house listing's
 * photos belong to its property.
 */
async function removeListingPhotos(urls: unknown[]): Promise<void> {
  await deletePhotos(urls.filter((url): url is string => typeof url === 'string' && url.includes('/rental-photos/')));
}

// ---------------------------------------------------------------------------
// Emailing the people staff tick.
// ---------------------------------------------------------------------------

/** A row id as Postgres makes them. Anything else can't be one, so it's "not found" without a query. */
export function isRowId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export type FollowUpRecipient = FollowUpSubject & { id: string; email: string | null };

type RecipientRow = {
  id: string;
  property_type: string;
  location: string;
  reference_code?: string;
  source_property_id?: string | null;
  owners?: { name: string; email: string | null } | null;
  brokers?: { name: string; email: string | null } | null;
};

/**
 * The people behind the rows staff ticked, read fresh. The browser sends only
 * ids, so nothing can be emailed that isn't on file. In-house listings have no
 * outside owner and are left out. In the order the ids came.
 */
export async function readFollowUpRecipients(audience: FollowUpAudience, ids: string[]): Promise<FollowUpRecipient[]> {
  const { data, error } =
    audience === 'owners'
      ? await supabase
          .from('rental_listings')
          .select('id, property_type, location, source_property_id, owners(name, email)')
          .in('id', ids)
      : await supabase
          .from('rental_requests')
          .select('id, property_type, location, reference_code, brokers(name, email)')
          .in('id', ids);
  if (error) throw error;

  const rows = (data ?? []) as unknown as RecipientRow[];
  const order = new Map(ids.map((id, index) => [id, index]));
  return rows
    .filter((row) => !row.source_property_id)
    .map((row) => {
      const person = audience === 'owners' ? row.owners : row.brokers;
      return {
        id: row.id,
        name: person?.name ?? '',
        email: person?.email ?? null,
        propertyType: row.property_type as RentalPropertyTypeValue,
        location: row.location as LocationValue,
        referenceCode: row.reference_code
      };
    })
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}
