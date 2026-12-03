import type { Metadata } from 'next';
import { getSiteCopy } from '@/lib/site-content';
import { type Locale } from '@/i18n/routing';
import { PageShell } from '@/components/page-shell';
import { ChatSection, type ChatPageState } from '@/components/chat-section';
import {
  chatFirstName,
  getChatByToken,
  isChatTableMissing,
  listChatMessages,
  markChatSeen,
  readChatParties
} from '@/lib/chat-store';
import { rentalPropertyTypeLabel } from '@/lib/rental-taxonomy';
import { locationLabel } from '@/lib/property-taxonomy';
import { formatPrice } from '@/lib/format-price';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: { locale: Locale } }): Promise<Metadata> {
  const copy = getSiteCopy(params.locale);
  return {
    title: `${copy.chatPage.eyebrow} — ${copy.seo.title}`,
    // A personal page behind a secret link: never indexed, and the link is not
    // passed on to any site this page links to.
    robots: { index: false, follow: false },
    referrer: 'no-referrer'
  };
}

export default async function ChatPage({ params }: { params: { locale: Locale; token: string } }) {
  const { locale, token } = params;
  const copy = getSiteCopy(locale);

  let state: ChatPageState = { kind: 'invalid' };
  try {
    const found = await getChatByToken(token);
    const parties = found ? await readChatParties(found.chat.matchId) : null;
    if (found && parties) {
      const other = found.side === 'owner' ? parties.broker : parties.owner;
      const unit = [
        `${rentalPropertyTypeLabel(parties.propertyType, locale)} — ${locationLabel(parties.location, locale)}`,
        ...(parties.price > 0 ? [formatPrice(parties.price, locale)] : [])
      ].join(' · ');
      state = {
        kind: 'chat',
        side: found.side,
        status: found.chat.status,
        // GOLD's own units: the owner side is GOLD, never a person's name.
        otherName: found.side === 'broker' && parties.inHouse ? copy.chatPage.gold : chatFirstName(other.name),
        unit,
        referenceCode: parties.referenceCode,
        messages: await listChatMessages(found.chat.id)
      };
      await markChatSeen(found.chat, found.side);
    }
  } catch (error) {
    // Before migration 013 the tables aren't there; the link then reads as invalid.
    if (!isChatTableMissing(error)) console.error('Could not load the chat', error);
  }

  return (
    <PageShell locale={locale} copy={copy}>
      <ChatSection copy={copy.chatPage} locale={locale} token={token} state={state} />
    </PageShell>
  );
}
