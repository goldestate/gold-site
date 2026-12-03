import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, getClientKey } from '@/lib/rate-limit';
import { CHAT_MESSAGE_MAX, cleanChatMessage, findContactDetails } from '@/lib/chat-guard';
import { addChatMessage, getChatByToken, isChatTableMissing, listChatMessages, markChatSeen } from '@/lib/chat-store';
import { emailNewChatMessage } from '@/lib/chat-notify';

export const dynamic = 'force-dynamic';

/**
 * The chat behind an owner's or broker's private link. The token is the only
 * key and says which side is writing. Nothing returned here names the other
 * side beyond what the page already shows: messages and the chat's status.
 */

const invalidLink = () => NextResponse.json({ error: 'This chat link is not valid.' }, { status: 404 });

function tooMany(retryAfterSeconds: number) {
  return NextResponse.json(
    { error: 'Too many requests. Please wait a minute and try again.', reason: 'rate' },
    { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } }
  );
}

/** What's new since `after` (the newest message the page has), and whether the chat is still open. */
export async function GET(request: NextRequest, { params }: { params: { token: string } }) {
  // The page checks every few seconds while it is open: about 110 checks in 15 minutes.
  const rateLimit = checkRateLimit(`chat-read:${getClientKey(request)}`, { max: 400 });
  if (!rateLimit.allowed) return tooMany(rateLimit.retryAfterSeconds);

  const after = request.nextUrl.searchParams.get('after') ?? undefined;
  if (after !== undefined && Number.isNaN(new Date(after).getTime())) {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }

  try {
    const found = await getChatByToken(params.token);
    if (!found) return invalidLink();
    const messages = await listChatMessages(found.chat.id, after);
    await markChatSeen(found.chat, found.side);
    return NextResponse.json({ status: found.chat.status, messages }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    // Before migration 013 there are no chats, so no link can be valid.
    if (isChatTableMissing(error)) return invalidLink();
    console.error('Could not read the chat', error);
    return NextResponse.json({ error: 'Could not load the chat. Please try again.' }, { status: 500 });
  }
}

/** Sends a message as the link's owner or broker. Contact details are refused, never stored. */
export async function POST(request: NextRequest, { params }: { params: { token: string } }) {
  const rateLimit = checkRateLimit(`chat-send:${getClientKey(request)}`, { max: 60 });
  if (!rateLimit.allowed) return tooMany(rateLimit.retryAfterSeconds);

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const input = (raw as { body?: unknown } | null)?.body;
  if (typeof input !== 'string') return NextResponse.json({ error: 'Missing message.' }, { status: 400 });

  const body = cleanChatMessage(input);
  if (!body) return NextResponse.json({ error: 'Write a message first.', reason: 'empty' }, { status: 400 });
  if (body.length > CHAT_MESSAGE_MAX) {
    return NextResponse.json({ error: 'The message is too long.', reason: 'long' }, { status: 400 });
  }
  if (findContactDetails(body)) {
    return NextResponse.json(
      { error: 'Phone numbers, emails and app links can’t be shared in the chat.', reason: 'contact' },
      { status: 422 }
    );
  }

  try {
    const found = await getChatByToken(params.token);
    if (!found) return invalidLink();
    if (found.chat.status === 'closed') {
      return NextResponse.json({ error: 'This chat is closed.', reason: 'closed' }, { status: 409 });
    }
    const message = await addChatMessage(found.chat.id, found.side, body);
    // The email decision reads the chat as it was before this message, then
    // records that they're here; after the reply, so a slow email never holds it.
    void (async () => {
      await emailNewChatMessage(found.chat, found.side);
      await markChatSeen(found.chat, found.side);
    })();
    return NextResponse.json({ message });
  } catch (error) {
    if (isChatTableMissing(error)) return invalidLink();
    console.error('Could not save the chat message', error);
    return NextResponse.json({ error: 'Could not send. Please try again.' }, { status: 500 });
  }
}
