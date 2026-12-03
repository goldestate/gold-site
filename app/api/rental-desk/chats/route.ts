import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { isRowId } from '@/lib/rental-desk-store';
import { isChatTableMissing, isMatchSent, openChatForMatch } from '@/lib/chat-store';
import { emailChatOpened } from '@/lib/chat-notify';

/**
 * Opens the chat of a match that was sent before chats existed: body { matchId }.
 * New matches get theirs when staff mark them sent. The owner and the broker
 * are emailed their links the first time only.
 */
export async function POST(request: NextRequest) {
  if (!(await requireAdmin(request))) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const matchId = (body as { matchId?: unknown } | null)?.matchId;
  if (!isRowId(matchId)) return NextResponse.json({ error: 'Match not found.' }, { status: 404 });

  try {
    const sent = await isMatchSent(matchId);
    if (sent === null) return NextResponse.json({ error: 'Match not found.' }, { status: 404 });
    if (!sent) return NextResponse.json({ error: 'Mark the match as sent first.' }, { status: 409 });

    const { chat, created } = await openChatForMatch(matchId);
    if (created) void emailChatOpened(chat);
    return NextResponse.json({ chat: { id: chat.id, status: chat.status }, created });
  } catch (error) {
    if (isChatTableMissing(error)) {
      return NextResponse.json({ error: 'Chats are not switched on yet: database update 013 is needed.' }, { status: 503 });
    }
    console.error('Could not open the chat', error);
    return NextResponse.json({ error: 'Could not open the chat. Please try again.' }, { status: 500 });
  }
}
