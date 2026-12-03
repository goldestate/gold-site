import { adminEmailAddress, isEmailShaped, sendEmail } from './email';
import { adminChatMessageEmail, chatMessageEmail, chatOpenedEmail } from './email-templates';
import { claimChatNotification, readChatParties, type Chat, type ChatParties, type ChatSender, type ChatSide } from './chat-store';

/**
 * Server-only. Telling the owner and the broker about their chat, by email with
 * their own link. Never throws: a chat message or a match must not fail
 * because an email did. Call it after the response is on its way.
 */

/** No email while they have the chat open (the page checks in every few seconds). */
const ACTIVE_MS = 2 * 60 * 1000;
/** At most one email per side per chat in this long, however many messages arrive. */
const QUIET_MS = 15 * 60 * 1000;

const within = (instant: string | null, ms: number) => Boolean(instant) && Date.now() - new Date(instant!).getTime() < ms;

/** When staff send a match and its chat opens: each side gets their own link. GOLD's own units have no outside owner. */
export async function emailChatOpened(chat: Chat, parties?: ChatParties | null): Promise<void> {
  try {
    const about = parties ?? (await readChatParties(chat.matchId));
    if (!about) return;
    const unit = { propertyType: about.propertyType, location: about.location };
    const sends: Promise<boolean>[] = [];
    if (isEmailShaped(about.broker.email)) {
      sends.push(
        sendEmail(
          chatOpenedEmail({
            to: about.broker.email.trim(),
            side: 'broker',
            name: about.broker.name,
            token: chat.brokerToken,
            unit,
            referenceCode: about.referenceCode
          })
        )
      );
    }
    if (!about.inHouse && isEmailShaped(about.owner.email)) {
      sends.push(
        sendEmail(
          chatOpenedEmail({
            to: about.owner.email.trim(),
            side: 'owner',
            name: about.owner.name,
            token: chat.ownerToken,
            unit,
            referenceCode: about.referenceCode
          })
        )
      );
    }
    await Promise.all(sends);
  } catch (error) {
    console.error('Could not email the chat links', error);
  }
}

/**
 * After a new message: the other side (both, when GOLD wrote), unless they are
 * on the chat right now or were emailed in the last 15 minutes. On GOLD's own
 * units the owner side is staff, so a broker's message goes to GOLD's inbox.
 */
export async function emailNewChatMessage(chat: Chat, sender: ChatSender): Promise<void> {
  try {
    const sides: ChatSide[] = sender === 'owner' ? ['broker'] : sender === 'broker' ? ['owner'] : ['owner', 'broker'];
    const parties = await readChatParties(chat.matchId);
    if (!parties) return;
    const unit = { propertyType: parties.propertyType, location: parties.location };

    for (const side of sides) {
      const seenAt = side === 'owner' ? chat.ownerSeenAt : chat.brokerSeenAt;
      const notifiedAt = side === 'owner' ? chat.ownerNotifiedAt : chat.brokerNotifiedAt;
      if (within(notifiedAt, QUIET_MS)) continue;

      if (side === 'owner' && parties.inHouse) {
        // Staff wrote it themselves, or nobody at GOLD wants these.
        const staff = adminEmailAddress();
        if (sender === 'staff' || !staff) continue;
        if (!(await claimChatNotification(chat, side))) continue;
        await sendEmail(adminChatMessageEmail({ to: staff, referenceCode: parties.referenceCode, unit }));
        continue;
      }

      if (within(seenAt, ACTIVE_MS)) continue;
      const person = side === 'owner' ? parties.owner : parties.broker;
      if (!isEmailShaped(person.email)) continue;
      if (!(await claimChatNotification(chat, side))) continue;
      await sendEmail(
        chatMessageEmail({
          to: person.email.trim(),
          name: person.name,
          token: side === 'owner' ? chat.ownerToken : chat.brokerToken,
          unit,
          from: sender
        })
      );
    }
  } catch (error) {
    console.error('Could not email about the new chat message', error);
  }
}
