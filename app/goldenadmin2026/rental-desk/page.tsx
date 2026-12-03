import { listMatchesWithListings, listRentalListings, listRentalRequests, type MatchWithListing } from '@/lib/rental-desk-store';
import { RentalDeskListingsPanel } from '@/components/admin/rental-desk-listings-panel';
import { RentalDeskRequestsPanel } from '@/components/admin/rental-desk-requests-panel';
import { readNdaIndex, type NdaAgreement } from '@/lib/nda-store';
import type { NdaSummary } from '@/components/admin/nda-badge';
import { LogoutButton } from '@/components/admin/logout-button';
import { AdminNav } from '@/components/admin/admin-nav';
import { CollapsibleSection } from '@/components/admin/collapsible-section';
import { RentalDeskChatsPanel } from '@/components/admin/rental-desk-chats-panel';
import { isChatTableMissing, listChatsForDesk, type DeskChat, type MatchChatSummary } from '@/lib/chat-store';

function groupMatchesByRequest(matches: MatchWithListing[]): Record<string, MatchWithListing[]> {
  const grouped: Record<string, MatchWithListing[]> = {};
  for (const match of matches) {
    (grouped[match.requestId] ??= []).push(match);
  }
  return grouped;
}

function summarize(byId: Record<string, NdaAgreement>): Record<string, NdaSummary> {
  return Object.fromEntries(
    Object.entries(byId).map(([id, nda]) => [id, { id: nda.id, status: nda.status, token: nda.token }])
  );
}

export default async function AdminRentalDeskPage() {
  const [requests, listings, matches, ndaIndex, chats] = await Promise.all([
    listRentalRequests(),
    listRentalListings(),
    listMatchesWithListings(),
    // Optional: before migration 007 there are no agreements, and the page
    // shows every submission as "No NDA" rather than failing.
    readNdaIndex().catch((error) => {
      console.error('Could not read the agreements', error);
      return { byRequest: {}, byListing: {} };
    }),
    // Null before migration 013: the page says chats aren't switched on yet.
    listChatsForDesk().catch((error): DeskChat[] | null => {
      if (!isChatTableMissing(error)) console.error('Could not read the chats', error);
      return null;
    })
  ]);
  const ndasByRequest = summarize(ndaIndex.byRequest);
  const ndasByListing = summarize(ndaIndex.byListing);

  const matchesByRequest = groupMatchesByRequest(matches);
  const pendingReviewCount = listings.filter((listing) => listing.status === 'pending_review').length;
  const chatsByMatch: Record<string, MatchChatSummary> | null = chats
    ? Object.fromEntries(
        chats.map((chat) => [
          chat.matchId,
          { id: chat.id, status: chat.status, messageCount: chat.messageCount, unread: chat.unread }
        ])
      )
    : null;
  const unreadChats = (chats ?? []).reduce((total, chat) => total + chat.unread, 0);

  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <AdminNav current="rental-desk" />
          <h1 className="mt-2 text-2xl font-medium uppercase tracking-[0.1em] text-white">Rental Desk</h1>
        </div>
        <LogoutButton />
      </div>

      <CollapsibleSection
        id="rental-desk-listings"
        title="Listings"
        count={listings.length}
        badge={
          pendingReviewCount > 0 ? (
            <span className="rounded-full bg-[rgba(217,179,85,0.18)] px-3 py-1 text-xs font-semibold uppercase tracking-[0.12em] text-[#D9B355]">
              {pendingReviewCount} pending review
            </span>
          ) : null
        }
      >
        <p className="mt-2 max-w-xl text-sm text-white/55">
          New listings arrive as &ldquo;Pending review&rdquo;. Approve one to &ldquo;Active&rdquo; to start matching it
          against open requests.
        </p>
        <div className="mt-5">
          <RentalDeskListingsPanel listings={listings} ndas={ndasByListing} />
        </div>
      </CollapsibleSection>

      <CollapsibleSection id="rental-desk-requests" title="Rental/Resale Requests" count={requests.length}>
        <p className="mt-2 max-w-xl text-sm text-white/55">
          Each rental request lists its best-scoring matches. Marking a match &ldquo;sent&rdquo; records that the broker
          was notified{chats ? ', opens a private chat between the owner and the broker, and emails them its link' : ''}.
          Resale requests get no automatic matches.
        </p>
        <div className="mt-5">
          <RentalDeskRequestsPanel
            requests={requests}
            matchesByRequest={matchesByRequest}
            ndas={ndasByRequest}
            chatsByMatch={chatsByMatch}
          />
        </div>
      </CollapsibleSection>

      <CollapsibleSection
        id="rental-desk-chats"
        title="Chats"
        count={chats?.length ?? 0}
        badge={
          unreadChats > 0 ? (
            <span className="rounded-full bg-[rgba(217,179,85,0.18)] px-3 py-1 text-xs font-semibold uppercase tracking-[0.12em] text-[#D9B355]">
              {unreadChats} new
            </span>
          ) : null
        }
      >
        <p className="mt-2 max-w-xl text-sm text-white/55">
          Owners and brokers talk here about a match without seeing each other&rsquo;s phone number or email. Messages
          with a phone number, email or WhatsApp link are blocked. You can read every chat, write in as GOLD, and close
          a chat.
        </p>
        <div className="mt-5">
          {chats ? (
            <RentalDeskChatsPanel chats={chats} />
          ) : (
            <div className="rounded-[1.5rem] border border-white/10 bg-white/5 p-8 text-center text-sm text-white/60">
              Chats are not switched on yet: database update 013 needs to be run in Supabase.
            </div>
          )}
        </div>
      </CollapsibleSection>
    </div>
  );
}
