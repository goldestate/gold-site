'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { RentalListingWithOwner } from '@/lib/rental-desk-store';
import { formatPrice } from '@/lib/format-price';
import { LOCATIONS, locationLabel } from '@/lib/property-taxonomy';
import {
  DEAL_TYPES,
  RENTAL_LISTING_STATUSES,
  RENTAL_PROPERTY_TYPES,
  dealTypeLabel,
  rentalPropertyTypeLabel,
  type RentalListingStatusValue
} from '@/lib/rental-taxonomy';
import { ReviewButtons } from './review-buttons';
import { adminFetch } from '@/lib/admin-fetch';
import { NdaBadge, type NdaSummary } from './nda-badge';
import { Chevron, ShowMoreButton, useShowMore } from './collapsible-section';
import { RentalDeskEmailBar, type EmailRecipient } from './rental-desk-email';
import {
  ALL,
  FilterChips,
  FilterSearch,
  FilterSelect,
  FilterSummary,
  countOptions,
  matchesSearch,
  useStoredState
} from './list-filters';

/** Newest first; older listings wait behind "Show more" so the page stays short. */
const FIRST_LISTINGS = 5;

/** Exact, unlike formatPrice, which rounds millions to one decimal. */
function egp(amount: number): string {
  return `EGP ${amount.toLocaleString('en-US')}`;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

const statusBadgeClass: Record<RentalListingStatusValue, string> = {
  pending_review: 'bg-[rgba(217,179,85,0.18)] text-[#D9B355]',
  active: 'bg-[rgba(90,200,120,0.15)] text-[#7ED9A0]',
  rented: 'bg-white/10 text-white/60',
  inactive: 'bg-red-400/10 text-red-300'
};

function BinIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
      <path d="M3.5 5.5h13M8 5.5V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M5.5 5.5l.7 10.1a1.5 1.5 0 0 0 1.5 1.4h4.6a1.5 1.5 0 0 0 1.5-1.4l.7-10.1M8.5 9v4.5M11.5 9v4.5" />
    </svg>
  );
}

/**
 * One listing, folded down to who, what and its status: its photos and dates
 * open on demand. An owner's listing can be ticked to email its owner, and
 * deleted after a second, explicit tap; an in-house one is a copy of a
 * property, so it's changed in Properties and has no owner to email.
 */
function ListingCard({
  listing,
  nda,
  selected,
  onToggle
}: {
  listing: RentalListingWithOwner;
  nda: NdaSummary | undefined;
  selected: boolean;
  onToggle: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusError, setStatusError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const inHouse = Boolean(listing.sourcePropertyId);
  const editHref = listing.sourcePropertyId ? `/goldenadmin2026/properties/${listing.sourcePropertyId}/edit` : null;

  const changeStatus = async (status: RentalListingStatusValue) => {
    if (status === listing.status) return;
    setSaving(true);
    setStatusError('');
    const result = await adminFetch(`/api/rental-desk/listings/${listing.id}`, { method: 'PATCH', body: { status } });
    setSaving(false);
    if (result.ok) router.refresh();
    else setStatusError(result.error);
  };

  const remove = async () => {
    setDeleting(true);
    setDeleteError('');
    const result = await adminFetch(`/api/rental-desk/listings/${listing.id}`, { method: 'DELETE' });
    if (result.ok) {
      router.refresh();
      return;
    }
    setDeleting(false);
    setDeleteError(result.error);
  };

  const resale = listing.dealType === 'resale';
  const facts = [
    dealTypeLabel(listing.dealType, 'en'),
    rentalPropertyTypeLabel(listing.propertyType, 'en'),
    listing.compoundName ? `${listing.compoundName}, ${locationLabel(listing.location, 'en')}` : locationLabel(listing.location, 'en'),
    resale ? `Total ${formatPrice(listing.price, 'en')}` : formatPrice(listing.price, 'en'),
    listing.area ? `${listing.area} m²` : null,
    listing.bedrooms ? `${listing.bedrooms} bed` : null,
    listing.furnished === null ? null : listing.furnished ? 'Furnished' : 'Unfurnished',
    `Added ${formatDate(listing.createdAt)}`
  ].filter((item): item is string => Boolean(item));

  return (
    <div className={`rounded-[1.5rem] border border-white/10 bg-white/5 p-5 sm:p-6 ${deleting || saving ? 'opacity-50' : ''}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          {inHouse ? (
            <span aria-hidden="true" className="h-4 w-4 shrink-0" />
          ) : (
            <input
              type="checkbox"
              checked={selected}
              onChange={onToggle}
              aria-label={`Select ${listing.owner.name} to email`}
              className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-[#D9B355]"
            />
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-white">{listing.owner.name}</span>
              {editHref ? (
                <Link
                  href={editHref}
                  className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-white/60 transition hover:bg-white/15 hover:text-white"
                >
                  In-house
                </Link>
              ) : null}
            </div>
            <a href={`tel:${listing.owner.phone}`} className="text-xs text-white/50 hover:text-[#D9B355]">
              {listing.owner.phone}
            </a>
            {listing.code ? <div className="mt-0.5 text-xs text-white/60">Code: {listing.code}</div> : null}
          </div>
        </div>
        <div className="flex flex-col items-end gap-2">
          <select
            value={listing.status}
            disabled={saving || deleting}
            aria-label={`Status of the listing from ${listing.owner.name}`}
            onChange={(event) => changeStatus(event.target.value as RentalListingStatusValue)}
            className={`rounded-full border-0 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.12em] outline-none ${
              statusBadgeClass[listing.status as RentalListingStatusValue] ?? 'bg-white/10 text-white/60'
            }`}
          >
            {RENTAL_LISTING_STATUSES.map((option) => (
              <option key={option.value} value={option.value} className="bg-[#231F20] text-white">
                {option.label}
              </option>
            ))}
          </select>
          <NdaBadge nda={nda} />
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-sm text-white/70">
        {facts.map((fact) => (
          <span key={fact}>{fact}</span>
        ))}
      </div>
      {listing.status === 'pending_review' && !inHouse ? (
        <ReviewButtons
          label={`the listing from ${listing.owner.name}`}
          busy={saving || deleting}
          onApprove={() => changeStatus('active')}
          onReject={() => changeStatus('inactive')}
        />
      ) : null}
      {statusError ? <p className="mt-2 text-sm text-red-300">{statusError}</p> : null}

      <div className="mt-4 flex items-center justify-between gap-2 border-t border-white/10 pt-3">
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          aria-expanded={open}
          className="inline-flex min-h-[44px] items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-white/70 transition hover:text-white"
        >
          Details
          {listing.photos.length > 0 ? (
            <span className="text-white/45">
              · {listing.photos.length} photo{listing.photos.length === 1 ? '' : 's'}
            </span>
          ) : null}
          <Chevron open={open} className="h-4 w-4" />
        </button>
        {inHouse && editHref ? (
          <Link
            href={editHref}
            className="inline-flex min-h-[44px] items-center px-2 text-xs font-semibold uppercase tracking-[0.14em] text-white/45 transition hover:text-[#D9B355]"
          >
            Edit in Properties
          </Link>
        ) : confirming ? null : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            aria-label={`Delete the listing from ${listing.owner.name}`}
            title="Delete"
            className="inline-flex h-11 w-11 flex-none items-center justify-center rounded-full text-red-300/70 transition hover:bg-red-400/10 hover:text-red-300"
          >
            <BinIcon />
          </button>
        )}
      </div>

      {confirming ? (
        <div className="mt-3 rounded-[1rem] border border-red-400/30 bg-red-400/10 p-4">
          <p className="text-sm text-white/85">
            Delete the listing from {listing.owner.name} for good?{' '}
            {[
              'Its matches',
              'their chats',
              ...(nda ? [nda.status === 'signed' ? 'its signed agreement' : 'its agreement'] : []),
              ...(listing.photos.length > 0 ? ['its photos'] : [])
            ]
              .join(', ')
              .replace(/, ([^,]*)$/, ' and $1')}{' '}
            go too. This can&rsquo;t be undone.
          </p>
          {deleteError ? <p className="mt-2 text-sm text-red-300">{deleteError}</p> : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={remove}
              disabled={deleting}
              className="min-h-[44px] rounded-full bg-red-500/80 px-5 text-xs font-semibold uppercase tracking-[0.14em] text-white transition hover:bg-red-500 disabled:opacity-60"
            >
              {deleting ? 'Deleting...' : 'Delete for good'}
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirming(false);
                setDeleteError('');
              }}
              disabled={deleting}
              className="min-h-[44px] rounded-full border border-white/15 px-5 text-xs font-semibold uppercase tracking-[0.14em] text-white/70 transition hover:text-white"
            >
              Keep it
            </button>
          </div>
        </div>
      ) : null}

      {open ? (
        <div className="mt-3 space-y-4">
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-xs uppercase tracking-[0.14em] text-white/40">Added</dt>
              <dd className="mt-1 text-white/80">{formatDate(listing.createdAt)}</dd>
            </div>
            {resale ? (
              <>
                <div>
                  <dt className="text-xs uppercase tracking-[0.14em] text-white/40">Down payment</dt>
                  <dd className="mt-1 text-white/80">{listing.downPayment !== null ? egp(listing.downPayment) : '—'}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-[0.14em] text-white/40">Remaining</dt>
                  <dd className="mt-1 text-white/80">{listing.remainingAmount !== null ? egp(listing.remainingAmount) : '—'}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-[0.14em] text-white/40">Total price</dt>
                  <dd className="mt-1 text-white/80">{egp(listing.price)}</dd>
                </div>
              </>
            ) : (
              <div>
                <dt className="text-xs uppercase tracking-[0.14em] text-white/40">Available from</dt>
                <dd className="mt-1 text-white/80">{listing.availableFrom ? formatDate(listing.availableFrom) : 'Now'}</dd>
              </div>
            )}
          </dl>
          {listing.description ? (
            <div>
              <div className="text-xs uppercase tracking-[0.14em] text-white/40">Description</div>
              <p dir="auto" className="mt-1 whitespace-pre-line text-sm text-white/80">{listing.description}</p>
            </div>
          ) : null}
          {listing.photos.length > 0 ? (
            <div className="grid grid-cols-3 gap-2">
              {listing.photos.map((url, index) => (
                <a key={url} href={url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-[0.75rem] bg-black/20">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt={`Photo ${index + 1} of the listing from ${listing.owner.name}`} loading="lazy" className="aspect-square w-full object-cover" />
                </a>
              ))}
            </div>
          ) : (
            <p className="text-xs uppercase tracking-[0.14em] text-white/40">No photos</p>
          )}
        </div>
      ) : null}
    </div>
  );
}

type ListingFilters = {
  search: string;
  status: string;
  /** Missing from filters saved before resale listings existed: read as "both". */
  deal?: string;
  location: string;
  type: string;
  agreement: string;
  source: string;
};
const NO_LISTING_FILTERS: ListingFilters = { search: '', status: ALL, deal: ALL, location: ALL, type: ALL, agreement: ALL, source: ALL };

/** What a submission's agreement filter compares against. */
export function agreementState(nda: NdaSummary | undefined): string {
  return nda ? (nda.status === 'signed' ? 'signed' : 'pending') : 'none';
}

export const AGREEMENT_OPTIONS = [
  { value: 'signed', label: 'NDA signed' },
  { value: 'pending', label: 'NDA not signed' },
  { value: 'none', label: 'No NDA' }
];

export function RentalDeskListingsPanel({
  listings,
  ndas
}: {
  listings: RentalListingWithOwner[];
  /** Agreements by listing id. */
  ndas: Record<string, NdaSummary>;
}) {
  const [filters, setFilters] = useStoredState<ListingFilters>('gold-admin:listing-filters', NO_LISTING_FILTERS);
  const set = (patch: Partial<ListingFilters>) => setFilters({ ...filters, ...patch });
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const filtered = listings.filter(
    (listing) =>
      (!filters.status || listing.status === filters.status) &&
      (!filters.deal || listing.dealType === filters.deal) &&
      (!filters.location || listing.location === filters.location) &&
      (!filters.type || listing.propertyType === filters.type) &&
      (!filters.agreement || agreementState(ndas[listing.id]) === filters.agreement) &&
      (!filters.source || (filters.source === 'in-house') === Boolean(listing.sourcePropertyId)) &&
      matchesSearch(
        filters.search,
        [
          listing.owner.name,
          listing.owner.phone,
          listing.code ?? '',
          listing.compoundName ?? '',
          locationLabel(listing.location, 'en'),
          rentalPropertyTypeLabel(listing.propertyType, 'en'),
          String(listing.price)
        ].join(' ')
      )
  );
  const filtering = Boolean(
    filters.search || filters.status || filters.deal || filters.location || filters.type || filters.agreement || filters.source
  );
  const shown = useShowMore(filtered, FIRST_LISTINGS);

  // Owners' listings only, and only those the filters show: nobody a filter
  // hides gets an email.
  const tickable = filtered.filter((listing) => !listing.sourcePropertyId);
  const allTicked = tickable.length > 0 && tickable.every((listing) => selected.has(listing.id));
  const recipients: EmailRecipient[] = tickable
    .filter((listing) => selected.has(listing.id))
    .map((listing) => ({
      id: listing.id,
      name: listing.owner.name,
      email: listing.owner.email,
      propertyType: listing.propertyType,
      location: listing.location
    }));

  if (listings.length === 0) {
    return (
      <div className="rounded-[1.5rem] border border-white/10 bg-white/5 p-10 text-center text-white/60">
        No rental listings yet.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-[1.5rem] border border-white/10 bg-white/[0.03] p-4">
        <FilterSearch value={filters.search} onChange={(value) => set({ search: value })} placeholder="Search by owner, phone, code or compound" />
        <FilterChips
          label="Listing status"
          options={countOptions(listings, RENTAL_LISTING_STATUSES, (listing) => listing.status)}
          value={filters.status}
          onChange={(value) => set({ status: value })}
        />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <FilterSelect
            label="Rental or resale"
            value={filters.deal ?? ALL}
            onChange={(value) => set({ deal: value })}
            options={countOptions(listings, DEAL_TYPES.map((item) => ({ value: item.value, label: item.en })), (listing) => listing.dealType)}
            anyLabel="Both"
          />
          <FilterSelect
            label="Location"
            value={filters.location}
            onChange={(value) => set({ location: value })}
            options={countOptions(listings, LOCATIONS.map((item) => ({ value: item.value, label: item.en })), (listing) => listing.location)}
            anyLabel="All locations"
          />
          <FilterSelect
            label="Type"
            value={filters.type}
            onChange={(value) => set({ type: value })}
            options={countOptions(listings, RENTAL_PROPERTY_TYPES.map((item) => ({ value: item.value, label: item.en })), (listing) => listing.propertyType)}
            anyLabel="All types"
          />
          <FilterSelect
            label="Agreement"
            value={filters.agreement}
            onChange={(value) => set({ agreement: value })}
            options={countOptions(listings, AGREEMENT_OPTIONS, (listing) => agreementState(ndas[listing.id]))}
            anyLabel="Any"
          />
          <FilterSelect
            label="Source"
            value={filters.source}
            onChange={(value) => set({ source: value })}
            options={countOptions(
              listings,
              [
                { value: 'owner', label: 'From owners' },
                { value: 'in-house', label: 'In-house' }
              ],
              (listing) => (listing.sourcePropertyId ? 'in-house' : 'owner')
            )}
            anyLabel="All"
          />
        </div>
        <FilterSummary
          shown={filtered.length}
          total={listings.length}
          noun="listings"
          filtering={filtering}
          onClear={() => setFilters(NO_LISTING_FILTERS)}
        />
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-[1.5rem] border border-white/10 bg-white/5 p-8 text-center text-sm text-white/60">
          No listings match these filters.{' '}
          <button
            type="button"
            onClick={() => setFilters(NO_LISTING_FILTERS)}
            className="font-semibold text-[#D9B355] underline-offset-2 hover:underline"
          >
            Clear filters
          </button>
        </div>
      ) : null}

      {tickable.length > 0 ? (
        <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-3 px-1 text-xs uppercase tracking-[0.14em] text-white/50">
          <input
            type="checkbox"
            checked={allTicked}
            onChange={() => setSelected(allTicked ? new Set() : new Set(tickable.map((listing) => listing.id)))}
            className="h-4 w-4 accent-[#D9B355]"
          />
          Select all ({tickable.length})
        </label>
      ) : null}

      {shown.visible.map((listing) => (
        <ListingCard
          key={listing.id}
          listing={listing}
          nda={ndas[listing.id]}
          selected={selected.has(listing.id)}
          onToggle={() => toggle(listing.id)}
        />
      ))}
      {shown.canToggle ? (
        <ShowMoreButton hidden={shown.hidden} all={shown.all} onClick={shown.toggle} noun="listings" />
      ) : null}

      <RentalDeskEmailBar
        audience="owners"
        recipients={recipients}
        onClear={() => setSelected(new Set())}
        onKeepOnly={(ids) => setSelected(new Set(ids))}
      />
    </div>
  );
}
