import { toAsciiDigits } from './phone';

/**
 * Owners and brokers chat through GOLD, never around it, so a chat message may
 * not carry a way to reach the other side directly: a phone number, an email
 * address, or a link to WhatsApp, Telegram or a social profile. Such a message
 * is refused and the sender is asked to take it out.
 *
 * Shared by the chat page (to say so before sending) and the API (which decides),
 * so it imports nothing server-only.
 */

export type ContactKind = 'phone' | 'email' | 'link';

/**
 * Digits that run on with at most a few spaces, dashes, dots or brackets
 * between them: "010 1234 5678", "+20-100-123-4567", "(02) 2345 6789".
 * Commas and slashes end a run, so prices ("12,500,000") and dates
 * ("05/01/2027") are never read as one long number.
 */
const DIGIT_RUN = /\+?\d(?:[ \t\-.()_]{0,3}\d)+/g;

/**
 * Egyptian mobiles are 11 digits and landlines 10 (with the leading 0). Prices
 * and areas people write without commas stay well under that; anything with a
 * + in front is an international number.
 */
function looksLikePhone(run: string): boolean {
  const digits = run.replace(/\D/g, '');
  if (digits.length >= 10) return true;
  return run.startsWith('+') && digits.length >= 8;
}

const EMAIL = /[a-z0-9._%+-]+\s*(?:@|\(at\)|\[at\])\s*[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/i;

/** Chat apps and profiles that would take the conversation off GOLD. Other links (maps, videos) are fine. */
const CONTACT_LINK =
  /\b(?:wa\.me|whatsapp\.com|chat\.whatsapp|t\.me|telegram\.(?:me|org|dog)|m\.me|messenger\.com|instagram\.com|facebook\.com|fb\.com|fb\.me|linkedin\.com|snapchat\.com|tiktok\.com|viber\.com)\b/i;

/** The first contact detail found in a message, or null when it is clean. */
export function findContactDetails(text: string): ContactKind | null {
  const ascii = toAsciiDigits(text);
  for (const run of ascii.match(DIGIT_RUN) ?? []) {
    if (looksLikePhone(run)) return 'phone';
  }
  if (EMAIL.test(ascii)) return 'email';
  if (CONTACT_LINK.test(ascii)) return 'link';
  return null;
}

export const CHAT_MESSAGE_MAX = 2000;

/**
 * A message as it is stored: line breaks kept, other control characters
 * dropped, no more than two blank lines in a row, trimmed.
 */
export function cleanChatMessage(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
