'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { MatchWithListing, RentalRequestWithBroker } from '@/lib/rental-desk-store';
import type { MatchChatSummary } from '@/lib/chat-store';
import { formatPrice } from '@/lib/format-price';
import { LOCATIONS, locationLabel } from '@/lib/property-taxonomy';
import {
  DEAL_TYPES,
  RENTAL_PROPERTY_TYPES,
  RENTAL_REQUEST_STATUS_LABELS,
  dealTypeLabel,
  rentalPropertyTypeLabel,
  type RentalRequestStatusValue
} from '@/lib/rental-taxonomy';
import { NdaBadge, type NdaSummary } from './nda-badge';
import { Chevron, ShowMoreButton, useShowMore } from './collapsible-section';
import { RentalDeskEmailBar, type EmailRecipient } from './rental-desk-email';
import { adminFetch } from '@/lib/admin-fetch';
import { ReviewButtons } from './review-buttons';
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
import { AGREEMENT_OPTIONS, agreementState } from './rental-desk-listings-panel';

const MAX_VISIBLE_MATCHES = 5;
type RequestFilters = {
  search: string;
  status: string;
  deal: string;
  location: string;
  type: string;
  agreement: string;
  matches: string;
};
const NO_REQUEST_FILTERS: RequestFilters = {
  search: '',
  status: ALL,
  deal: ALL,
  location: ALL,
  type: ALL,
  agreement: ALL,
  matches: ALL
};

/** Newest first; older requests wait behind "Show more" so the page stays short. */
const FIRST_REQUESTS = 5;

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

const requestStatusBadgeClass: Record<RentalRequestStatusValue, string> = {
  pending_review: 'bg-[rgba(217,179,85,0.18)] text-[#D9B355]',
  new: 'bg-white/10 text-white/60',
  matching: 'bg-[rgba(217,179,85,0.18)] text-[#D9B355]',
  matches_sent: 'bg-[rgba(90,200,120,0.15)] text-[#7ED9A0]',
  closed: 'bg-white/10 text-white/40',
  expired: 'bg-red-400/10 text-red-300'
};

function scoreBadgeClass(score: number): string {
  if (score >= 80) return 'bg-[rgba(90,200,120,0.15)] text-[#7ED9A0]';
  if (score >= 65) return 'bg-[rgba(217,179,85,0.18)] text-[#D9B355]';
  return 'bg-white/10 text-white/60';
}

/**
 * A sent match's chat: a link to it under Chats, or, for a match sent before
 * chats existed, a button that opens one (and emails both sides their links).
 * Nothing before migration 013 (`chatsByMatch` is null then).
 */
function MatchChat({ matchId, chat }: { matchId: string; chat: MatchChatSummary | undefined }) {
  const router = useRouter();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');

  if (chat) {
    return (
      <a
        href={`#chat-${chat.id}`}
        className="whitespace-nowrap rounded-full border border-white/15 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-white/65 transition hover:text-white"
      >
        Chat{chat.status === 'closed' ? ' (closed)' : ''} · {chat.messageCount}
        {chat.unread > 0 ? <span className="text-[#D9B355]"> · {chat.unread} new</span> : null}
      </a>
    );
  }

  const open = async () => {
    setOpening(true);
    setError('');
    const result = await adminFetch('/api/rental-desk/chats', { method: 'POST', body: { matchId } });
    setOpening(false);
    if (result.ok) router.refresh();
    else setError(result.error);
  };

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={open}
        disabled={opening}
        className="whitespace-nowrap rounded-full border border-white/15 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-white/65 transition hover:text-white disabled:opacity-60"
      >
        {opening ? 'Opening...' : 'Open chat'}
      </button>
      {error ? <span className="text-xs text-red-300">{error}</span> : null}
    </span>
  );
}

function MatchRow({
  match,
  onSent,
  chat,
  chatsReady
}: {
  match: MatchWithListing;
  onSent: (matchId: string) => Promise<void>;
  chat: MatchChatSummary | undefined;
  chatsReady: boolean;
}) {
  const [isSending, setIsSending] = useState(false);

  const handleSend = async () => {
    setIsSending(true);
    try {
      await onSent(match.id);
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[1rem] border border-white/10 bg-black/20 px-4 py-3">
      <div className="flex items-center gap-3">
        <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${scoreBadgeClass(match.matchScore)}`}>
          {match.matchScore}%
        </span>
        <div>
          <div className="text-sm text-white">
            {rentalPropertyTypeLabel(match.listing.propertyType, 'en')} · {locationLabel(match.listing.location, 'en')} ·{' '}
            {formatPrice(match.listing.price, 'en')}
          </div>
          <div className="text-xs text-white/50">
            Owner: {match.listing.owner.name} ({match.listing.owner.phone})
            {match.listing.code ? ` · Code: ${match.listing.code}` : ''}
          </div>
        </div>
      </div>
      {match.sentToBroker ? (
        <span className="flex flex-wrap items-center justify-end gap-2">
          <span className="rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-white/50">
            Sent {match.sentAt ? formatDate(match.sentAt) : ''}
          </span>
          {chatsReady ? <MatchChat matchId={match.id} chat={chat} /> : null}
        </span>
      ) : (
        <button
          type="button"
          onClick={handleSend}
          disabled={isSending}
          className="btn-gold rounded-full px-4 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isSending ? 'Sending...' : 'Mark as sent'}
        </button>
      )}
    </div>
  );
}

/**
 * One request, folded down to who and what: its matches open on demand, it can
 * be ticked to email the broker, and an unwanted request can be deleted after a
 * second, explicit tap.
 */
function RequestCard({
  request,
  matches,
  nda,
  onSent,
  selected,
  onToggle,
  chatsByMatch
}: {
  request: RentalRequestWithBroker;
  matches: MatchWithListing[];
  nda: NdaSummary | undefined;
  onSent: (matchId: string) => Promise<void>;
  selected: boolean;
  onToggle: () => void;
  chatsByMatch: Record<string, MatchChatSummary> | null;
}) {
  const router = useRouter();
  const [showMatches, setShowMatches] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [reviewError, setReviewError] = useState('');

  const review = async (decision: 'approve' | 'reject') => {
    setReviewing(true);
    setReviewError('');
    const result = await adminFetch(`/api/rental-desk/requests/${request.id}`, { method: 'PATCH', body: { decision } });
    setReviewing(false);
    if (result.ok) router.refresh();
    else setReviewError(result.error);
  };

  const visibleMatches = matches.slice(0, MAX_VISIBLE_MATCHES);
  const hiddenCount = matches.length - visibleMatches.length;
  const toSend = matches.filter((match) => !match.sentToBroker).length;

  const remove = async () => {
    setDeleting(true);
    setDeleteError('');
    const result = await adminFetch(`/api/rental-desk/requests/${request.id}`, { method: 'DELETE' });
    if (result.ok) {
      router.refresh();
      return;
    }
    setDeleting(false);
    setDeleteError(result.error);
  };

  return (
    <div className={`rounded-[1.5rem] border border-white/10 bg-white/5 p-5 sm:p-6 ${deleting || reviewing ? 'opacity-50' : ''}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <input
            type="checkbox"
            checked={selected}
            onChange={onToggle}
            aria-label={`Select ${request.referenceCode} from ${request.broker.name} to email`}
            className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[#D9B355]"
          />
          <div className="min-w-0">
            <div className="font-serif text-xs uppercase tracking-[0.3em] text-[rgba(217,179,85,0.9)]">
              {request.referenceCode} · {dealTypeLabel(request.dealType, 'en')}
            </div>
            <div className="mt-1 text-white">
              {request.broker.name}
              {request.broker.company ? ` · ${request.broker.company}` : ''}
            </div>
            <a href={`tel:${request.broker.phone}`} className="text-xs text-white/50 hover:text-[#D9B355]">
              {request.broker.phone}
            </a>
            {request.code ? <div className="mt-0.5 text-xs text-white/60">Code: {request.code}</div> : null}
          </div>
        </div>
        <div className="flex flex-col items-end gap-2">
          <span
            className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.12em] ${
              requestStatusBadgeClass[request.status as RentalRequestStatusValue] ?? 'bg-white/10 text-white/60'
            }`}
          >
            {RENTAL_REQUEST_STATUS_LABELS[request.status as RentalRequestStatusValue] ?? request.status}
          </span>
          <NdaBadge nda={nda} />
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-sm text-white/70">
        <span>{rentalPropertyTypeLabel(request.propertyType, 'en')}</span>
        <span>
          {request.compoundName ? `${request.compoundName}, ` : ''}
          {locationLabel(request.location, 'en')}
        </span>
        {request.budgetMin || request.budgetMax ? (
          <span>
            Budget: {request.budgetMin ? formatPrice(request.budgetMin, 'en') : 'Any'} –{' '}
            {request.budgetMax ? formatPrice(request.budgetMax, 'en') : 'Any'}
          </span>
        ) : null}
        {request.bedrooms ? <span>{request.bedrooms}+ beds</span> : null}
        {request.furnished !== null ? <span>{request.furnished ? 'Furnished' : 'Unfurnished'}</span> : null}
        {request.moveInDate ? <span>Move-in: {formatDate(request.moveInDate)}</span> : null}
      </div>
      {request.notes ? <p className="mt-2 text-sm text-white/50">{request.notes}</p> : null}
      {request.status === 'pending_review' ? (
        <ReviewButtons
          label={`${request.referenceCode} from ${request.broker.name}`}
          busy={reviewing || deleting}
          onApprove={() => review('approve')}
          onReject={() => review('reject')}
        />
      ) : null}
      {reviewError ? <p className="mt-2 text-sm text-red-300">{reviewError}</p> : null}

      <div className="mt-4 flex items-center justify-between gap-2 border-t border-white/10 pt-3">
        {request.dealType === 'resale' ? (
          <p className="text-xs uppercase tracking-[0.14em] text-white/40">No automatic matches for resale</p>
        ) : matches.length === 0 ? (
          <p className="text-xs uppercase tracking-[0.14em] text-white/40">No matches yet</p>
        ) : (
          <button
            type="button"
            onClick={() => setShowMatches((open) => !open)}
            aria-expanded={showMatches}
            className="inline-flex min-h-[44px] items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-white/70 transition hover:text-white"
          >
            Matches ({matches.length})
            {toSend > 0 ? <span className="text-[#D9B355]">· {toSend} to send</span> : null}
            <Chevron open={showMatches} className="h-4 w-4" />
          </button>
        )}
        {confirming ? null : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            aria-label={`Delete ${request.referenceCode}`}
            title="Delete"
            className="inline-flex h-11 w-11 flex-none items-center justify-center rounded-full text-red-300/70 transition hover:bg-red-400/10 hover:text-red-300"
          >
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
              <path d="M3.5 5.5h13M8 5.5V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M5.5 5.5l.7 10.1a1.5 1.5 0 0 0 1.5 1.4h4.6a1.5 1.5 0 0 0 1.5-1.4l.7-10.1M8.5 9v4.5M11.5 9v4.5" />
            </svg>
          </button>
        )}
      </div>

      {confirming ? (
        <div className="mt-3 rounded-[1rem] border border-red-400/30 bg-red-400/10 p-4">
          <p className="text-sm text-white/85">
            Delete {request.referenceCode} for good? Its matches
            {nda ? (nda.status === 'signed' ? ', their chats and its signed agreement' : ', their chats and its agreement') : ' and their chats'}{' '}
            go too. This
            can&rsquo;t be undone.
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

      {showMatches && matches.length > 0 ? (
        <div className="mt-3 space-y-2">
          {visibleMatches.map((match) => (
            <MatchRow
              key={match.id}
              match={match}
              onSent={onSent}
              chat={chatsByMatch?.[match.id]}
              chatsReady={chatsByMatch !== null}
            />
          ))}
          {hiddenCount > 0 ? (
            <p className="text-xs text-white/40">+{hiddenCount} more match{hiddenCount === 1 ? '' : 'es'}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function RentalDeskRequestsPanel({
  requests,
  matchesByRequest,
  ndas,
  chatsByMatch
}: {
  requests: RentalRequestWithBroker[];
  matchesByRequest: Record<string, MatchWithListing[]>;
  /** Agreements by request id. */
  ndas: Record<string, NdaSummary>;
  /** Chats by match id; null before migration 013, when there are none. */
  chatsByMatch: Record<string, MatchChatSummary> | null;
}) {
  const router = useRouter();
  const [error, setError] = useState('');
  const [filters, setFilters] = useStoredState<RequestFilters>('gold-admin:request-filters', NO_REQUEST_FILTERS);
  const set = (patch: Partial<RequestFilters>) => setFilters({ ...filters, ...patch });
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Matching only pairs rentals with rental listings. Any a resale request has
  // came from before migration 009, when the database couldn't tell them apart.
  const matchesFor = (request: RentalRequestWithBroker): MatchWithListing[] =>
    request.dealType === 'resale' ? [] : matchesByRequest[request.id] ?? [];

  const matchState = (request: RentalRequestWithBroker): string => {
    const matches = matchesFor(request);
    if (matches.length === 0) return 'none';
    return matches.some((match) => !match.sentToBroker) ? 'to-send' : 'all-sent';
  };

  const filtered = requests.filter(
    (request) =>
      (!filters.status || request.status === filters.status) &&
      (!filters.deal || request.dealType === filters.deal) &&
      (!filters.location || request.location === filters.location) &&
      (!filters.type || request.propertyType === filters.type) &&
      (!filters.agreement || agreementState(ndas[request.id]) === filters.agreement) &&
      (!filters.matches || matchState(request) === filters.matches) &&
      matchesSearch(
        filters.search,
        [
          request.referenceCode,
          request.broker.name,
          request.broker.company ?? '',
          request.broker.phone,
          request.notes ?? '',
          request.code ?? '',
          request.compoundName ?? '',
          locationLabel(request.location, 'en'),
          rentalPropertyTypeLabel(request.propertyType, 'en')
        ].join(' ')
      )
  );
  const filtering = Boolean(
    filters.search || filters.status || filters.deal || filters.location || filters.type || filters.agreement || filters.matches
  );
  const shown = useShowMore(filtered, FIRST_REQUESTS);

  // Only the requests the filters show: nobody a filter hides gets an email.
  const allTicked = filtered.length > 0 && filtered.every((request) => selected.has(request.id));
  const recipients: EmailRecipient[] = filtered
    .filter((request) => selected.has(request.id))
    .map((request) => ({
      id: request.id,
      name: request.broker.name,
      email: request.broker.email,
      propertyType: request.propertyType,
      location: request.location,
      referenceCode: request.referenceCode
    }));

  const handleMarkSent = async (matchId: string) => {
    setError('');
    try {
      const response = await fetch(`/api/rental-desk/matches/${matchId}`, { method: 'PATCH' });
      if (!response.ok) {
        setError('Could not mark this match as sent. Please try again.');
        return;
      }
      router.refresh();
    } catch {
      setError('Could not reach the server. Please try again.');
    }
  };

  if (requests.length === 0) {
    return (
      <div className="rounded-[1.5rem] border border-white/10 bg-white/5 p-10 text-center text-white/60">
        No requests yet.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-[1.5rem] border border-white/10 bg-white/[0.03] p-4">
        <FilterSearch value={filters.search} onChange={(value) => set({ search: value })} placeholder="Search by reference, broker or code" />
        <FilterChips
          label="Request status"
          options={countOptions(
            requests,
            (Object.keys(RENTAL_REQUEST_STATUS_LABELS) as RentalRequestStatusValue[]).map((value) => ({
              value,
              label: RENTAL_REQUEST_STATUS_LABELS[value]
            })),
            (request) => request.status
          )}
          value={filters.status}
          onChange={(value) => set({ status: value })}
        />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <FilterSelect
            label="Rental or resale"
            value={filters.deal}
            onChange={(value) => set({ deal: value })}
            options={countOptions(requests, DEAL_TYPES.map((item) => ({ value: item.value, label: item.en })), (request) => request.dealType)}
            anyLabel="Both"
          />
          <FilterSelect
            label="Location"
            value={filters.location}
            onChange={(value) => set({ location: value })}
            options={countOptions(requests, LOCATIONS.map((item) => ({ value: item.value, label: item.en })), (request) => request.location)}
            anyLabel="All locations"
          />
          <FilterSelect
            label="Type"
            value={filters.type}
            onChange={(value) => set({ type: value })}
            options={countOptions(requests, RENTAL_PROPERTY_TYPES.map((item) => ({ value: item.value, label: item.en })), (request) => request.propertyType)}
            anyLabel="All types"
          />
          <FilterSelect
            label="Agreement"
            value={filters.agreement}
            onChange={(value) => set({ agreement: value })}
            options={countOptions(requests, AGREEMENT_OPTIONS, (request) => agreementState(ndas[request.id]))}
            anyLabel="Any"
          />
          <FilterSelect
            label="Matches"
            value={filters.matches}
            onChange={(value) => set({ matches: value })}
            options={countOptions(
              requests,
              [
                { value: 'to-send', label: 'Matches to send' },
                { value: 'all-sent', label: 'All sent' },
                { value: 'none', label: 'No matches yet' }
              ],
              matchState
            )}
            anyLabel="Any"
          />
        </div>
        <FilterSummary
          shown={filtered.length}
          total={requests.length}
          noun="requests"
          filtering={filtering}
          onClear={() => setFilters(NO_REQUEST_FILTERS)}
        />
      </div>

      {error ? (
        <div className="rounded-[1rem] border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-300">
          {error}
        </div>
      ) : null}

      {filtered.length === 0 ? (
        <div className="rounded-[1.5rem] border border-white/10 bg-white/5 p-8 text-center text-sm text-white/60">
          No requests match these filters.{' '}
          <button
            type="button"
            onClick={() => setFilters(NO_REQUEST_FILTERS)}
            className="font-semibold text-[#D9B355] underline-offset-2 hover:underline"
          >
            Clear filters
          </button>
        </div>
      ) : null}

      {filtered.length > 0 ? (
        <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-3 px-1 text-xs uppercase tracking-[0.14em] text-white/50">
          <input
            type="checkbox"
            checked={allTicked}
            onChange={() => setSelected(allTicked ? new Set() : new Set(filtered.map((request) => request.id)))}
            className="h-4 w-4 accent-[#D9B355]"
          />
          Select all ({filtered.length})
        </label>
      ) : null}

      {shown.visible.map((request) => (
        <RequestCard
          key={request.id}
          request={request}
          matches={matchesFor(request)}
          nda={ndas[request.id]}
          onSent={handleMarkSent}
          selected={selected.has(request.id)}
          onToggle={() => toggle(request.id)}
          chatsByMatch={chatsByMatch}
        />
      ))}

      {shown.canToggle ? (
        <ShowMoreButton hidden={shown.hidden} all={shown.all} onClick={shown.toggle} noun="requests" />
      ) : null}

      <RentalDeskEmailBar
        audience="brokers"
        recipients={recipients}
        onClear={() => setSelected(new Set())}
        onKeepOnly={(ids) => setSelected(new Set(ids))}
      />
    </div>
  );
}
