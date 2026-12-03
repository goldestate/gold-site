import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { isRowId } from '@/lib/rental-desk-store';
import { CHAT_MESSAGE_MAX, cleanChatMessage } from '@/lib/chat-guard';
import { addChatMessage, getChatById, listChatMessages, markChatSeen, setChatStatus } from '@/lib/chat-store';
import { emailNewChatMessage } from '@/lib/chat-notify';

export const dynamic = 'force-dynamic';

const unauthorized = () => NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
const notFound = () => NextResponse.json({ error: 'Chat not found.' }, { status: 404 });

/** The whole thread, for staff. Opening it counts as staff having read it. */
export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  if (!(await requireAdmin(request))) return unauthorized();
  if (!isRowId(params.id)) return notFound();
  try {
    const chat = await getChatById(params.id);
    if (!chat) return notFound();
    const messages = await listChatMessages(chat.id);
    await markChatSeen(chat, 'staff', { force: true });
    return NextResponse.json({ status: chat.status, messages }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Could not read the chat for staff', error);
    return NextResponse.json({ error: 'Could not load the chat. Please try again.' }, { status: 500 });
  }
}

/**
 * Staff write in as GOLD: body { body }. Both sides see it and are emailed.
 * Staff may share GOLD's own number, so their messages aren't checked for contacts.
 */
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  if (!(await requireAdmin(request))) return unauthorized();
  if (!isRowId(params.id)) return notFound();

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const input = (raw as { body?: unknown } | null)?.body;
  const body = typeof input === 'string' ? cleanChatMessage(input) : '';
  if (!body) return NextResponse.json({ error: 'Write a message first.' }, { status: 400 });
  if (body.length > CHAT_MESSAGE_MAX) {
    return NextResponse.json({ error: `Keep it under ${CHAT_MESSAGE_MAX.toLocaleString('en-US')} characters.` }, { status: 400 });
  }

  try {
    const chat = await getChatById(params.id);
    if (!chat) return notFound();
    if (chat.status === 'closed') {
      return NextResponse.json({ error: 'This chat is closed. Reopen it to write.' }, { status: 409 });
    }
    const message = await addChatMessage(chat.id, 'staff', body);
    await markChatSeen(chat, 'staff', { force: true });
    void emailNewChatMessage(chat, 'staff');
    return NextResponse.json({ message });
  } catch (error) {
    console.error('Could not save the staff chat message', error);
    return NextResponse.json({ error: 'Could not send. Please try again.' }, { status: 500 });
  }
}

/** Closes or reopens a chat: body { status: 'open' | 'closed' }. A closed chat stays readable; nobody can write. */
export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  if (!(await requireAdmin(request))) return unauthorized();
  if (!isRowId(params.id)) return notFound();

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const status = (raw as { status?: unknown } | null)?.status;
  if (status !== 'open' && status !== 'closed') {
    return NextResponse.json({ error: 'Invalid status.' }, { status: 400 });
  }

  try {
    const chat = await setChatStatus(params.id, status);
    if (!chat) return notFound();
    return NextResponse.json({ chat: { id: chat.id, status: chat.status } });
  } catch (error) {
    console.error('Could not change the chat status', error);
    return NextResponse.json({ error: 'Could not update the chat. Please try again.' }, { status: 500 });
  }
}
