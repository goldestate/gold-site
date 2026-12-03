import { randomBytes } from 'node:crypto';
import { supabase } from './supabase';
import type { LocationValue } from './property-taxonomy';
import type { RentalPropertyTypeValue } from './rental-taxonomy';

/**
 * Server-only. The owner–broker chat (migration 013): one chat per match, opened
 * when staff mark the match sent. The owner and the broker each have their own
 * secret link, so the chat page knows who is writing without an account. Staff
 * read every chat on the Rental Desk and write in as GOLD.
 *
 * Nothing here ever hands one side the other's phone number or email: the chat
 * page gets a first name and a role, and only the Rental Desk sees the rest.
 */

export type ChatSide = 'owner' | 'broker';
export type ChatSender = ChatSide | 'staff';
export type ChatStatus = 'open' | 'closed';

export type Chat = {
  id: string;
  matchId: string;
  ownerToken: string;
  brokerToken: string;
  status: ChatStatus;
  ownerSeenAt: string | null;
  brokerSeenAt: string | null;
  staffSeenAt: string | null;
  ownerNotifiedAt: string | null;
  brokerNotifiedAt: string | null;
  createdAt: string;
};

type ChatRow = {
  id: string;
  match_id: string;
  owner_token: string;
  broker_token: string;
  status: string;
  owner_seen_at: string | null;
  broker_seen_at: string | null;
  staff_seen_at: string | null;
  owner_notified_at: string | null;
  broker_notified_at: string | null;
  created_at: string;
};

function rowToChat(row: ChatRow): Chat {
  return {
    id: row.id,
    matchId: row.match_id,
    ownerToken: row.owner_token,
    brokerToken: row.broker_token,
    status: row.status === 'closed' ? 'closed' : 'open',
    ownerSeenAt: row.owner_seen_at,
    brokerSeenAt: row.broker_seen_at,
    staffSeenAt: row.staff_seen_at,
    ownerNotifiedAt: row.owner_notified_at,
    brokerNotifiedAt: row.broker_notified_at,
    createdAt: row.created_at
  };
}

export type ChatMessage = {
  id: string;
  sender: ChatSender;
  body: string;
  createdAt: string;
};

type MessageRow = { id: string; chat_id: string; sender: string; body: string; created_at: string };

function rowToMessage(row: MessageRow): ChatMessage {
  return {
    id: row.id,
    sender: row.sender === 'owner' || row.sender === 'broker' ? row.sender : 'staff',
    body: row.body,
    createdAt: row.created_at
  };
}

/** The chat tables aren't there yet: migration 013 not run. */
export function isChatTableMissing(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'PGRST205' || code === '42P01';
}

/** 32 random bytes, URL-safe, like the signing links: a chat link can't be guessed or walked. */
function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function isChatTokenShaped(value: string): boolean {
  return /^[A-Za-z0-9_-]{40,64}$/.test(value);
}

/**
 * The match's chat, made on first call. `created` says whether it is new, so
 * the owner and broker are emailed their links once. Throws when the database
 * refuses, including before migration 013 (see isChatTableMissing).
 */
export async function openChatForMatch(matchId: string): Promise<{ chat: Chat; created: boolean }> {
  const existing = await readChatForMatch(matchId);
  if (existing) return { chat: existing, created: false };

  const { data, error } = await supabase
    .from('match_chats')
    .insert({ match_id: matchId, owner_token: newToken(), broker_token: newToken() })
    .select('*')
    .single();
  if (!error) return { chat: rowToChat(data as ChatRow), created: true };

  // A second tap got there first: that chat is the one.
  if ((error as { code?: unknown }).code === '23505') {
    const made = await readChatForMatch(matchId);
    if (made) return { chat: made, created: false };
  }
  throw error;
}

async function readChatForMatch(matchId: string): Promise<Chat | null> {
  const { data, error } = await supabase.from('match_chats').select('*').eq('match_id', matchId).maybeSingle();
  if (error) throw error;
  return data ? rowToChat(data as ChatRow) : null;
}

export async function getChatById(id: string): Promise<Chat | null> {
  const { data, error } = await supabase.from('match_chats').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data ? rowToChat(data as ChatRow) : null;
}

/** The chat behind a link, and whose link it is. Null for an unknown or malformed token. */
export async function getChatByToken(token: string): Promise<{ chat: Chat; side: ChatSide } | null> {
  if (!isChatTokenShaped(token)) return null;
  for (const side of ['owner', 'broker'] as const) {
    const { data, error } = await supabase.from('match_chats').select('*').eq(`${side}_token`, token).maybeSingle();
    if (error) throw error;
    if (data) return { chat: rowToChat(data as ChatRow), side };
  }
  return null;
}

/** Who and what a chat is about. Server-only: it carries contact details the chat page must never get. */
export type ChatParties = {
  referenceCode: string;
  propertyType: RentalPropertyTypeValue;
  location: LocationValue;
  price: number;
  /** One of GOLD's own units: staff are the owner side, and no outside owner is emailed. */
  inHouse: boolean;
  owner: { name: string; phone: string; email: string | null };
  broker: { name: string; phone: string; company: string | null; email: string | null };
};

type PartiesRow = {
  id: string;
  rental_requests: {
    reference_code: string;
    brokers: { name: string; phone: string; company: string | null; email: string | null } | null;
  } | null;
  rental_listings: {
    property_type: string;
    location: string;
    price: number | null;
    source_property_id: string | null;
    owners: { name: string; phone: string; email: string | null } | null;
  } | null;
};

const PARTIES_SELECT =
  'id, rental_requests(reference_code, brokers(name, phone, company, email)), rental_listings(property_type, location, price, source_property_id, owners(name, phone, email))';

function rowToParties(row: PartiesRow): ChatParties | null {
  const request = row.rental_requests;
  const listing = row.rental_listings;
  if (!request || !listing) return null;
  return {
    referenceCode: request.reference_code,
    propertyType: listing.property_type as RentalPropertyTypeValue,
    location: listing.location as LocationValue,
    price: Number(listing.price) || 0,
    inHouse: Boolean(listing.source_property_id),
    owner: {
      name: listing.owners?.name ?? '',
      phone: listing.owners?.phone ?? '',
      email: listing.owners?.email ?? null
    },
    broker: {
      name: request.brokers?.name ?? '',
      phone: request.brokers?.phone ?? '',
      company: request.brokers?.company ?? null,
      email: request.brokers?.email ?? null
    }
  };
}

export async function readChatParties(matchId: string): Promise<ChatParties | null> {
  const { data, error } = await supabase.from('matches').select(PARTIES_SELECT).eq('id', matchId).maybeSingle();
  if (error) throw error;
  return data ? rowToParties(data as unknown as PartiesRow) : null;
}

/**
 * What the other side is called on the chat page: their first name, never
 * their full name, company or anything to look them up by. Empty when the
 * first word isn't a name (digits, an email), and the page then says the role.
 */
export function chatFirstName(fullName: string): string {
  const first = fullName.trim().split(/\s+/)[0] ?? '';
  if (!first || /[\d@]/.test(first) || first.length > 30) return '';
  return first;
}

const MESSAGES_PER_READ = 500;

/** Oldest first. With `after`, only messages newer than that instant (the page asking what's new). */
export async function listChatMessages(chatId: string, after?: string): Promise<ChatMessage[]> {
  let query = supabase.from('chat_messages').select('id, chat_id, sender, body, created_at').eq('chat_id', chatId);
  if (after) query = query.gt('created_at', after);
  const { data, error } = await query.order('created_at', { ascending: true }).limit(MESSAGES_PER_READ);
  if (error) throw error;
  return ((data ?? []) as MessageRow[]).map(rowToMessage);
}

export async function addChatMessage(chatId: string, sender: ChatSender, body: string): Promise<ChatMessage> {
  const { data, error } = await supabase
    .from('chat_messages')
    .insert({ chat_id: chatId, sender, body })
    .select('id, chat_id, sender, body, created_at')
    .single();
  if (error) throw error;
  return rowToMessage(data as MessageRow);
}

const SEEN_EVERY_MS = 60 * 1000;

/**
 * Records that this side has the chat open, at most once a minute (the page
 * asks for new messages every few seconds). Best effort: a missed update only
 * means an email that wasn't needed.
 */
export async function markChatSeen(chat: Chat, by: ChatSender, { force = false } = {}): Promise<void> {
  const last = by === 'owner' ? chat.ownerSeenAt : by === 'broker' ? chat.brokerSeenAt : chat.staffSeenAt;
  if (!force && last && Date.now() - new Date(last).getTime() < SEEN_EVERY_MS) return;
  const { error } = await supabase
    .from('match_chats')
    .update({ [`${by}_seen_at`]: new Date().toISOString() })
    .eq('id', chat.id);
  if (error) console.error('Could not record that the chat was seen', error);
}

/**
 * Takes this side's turn to be emailed: stamps the time, but only if nobody
 * else stamped it since the chat was read, so two messages at once send one
 * email. True when this call may send.
 */
export async function claimChatNotification(chat: Chat, side: ChatSide): Promise<boolean> {
  const column = `${side}_notified_at`;
  const previous = side === 'owner' ? chat.ownerNotifiedAt : chat.brokerNotifiedAt;
  const update = supabase.from('match_chats').update({ [column]: new Date().toISOString() }).eq('id', chat.id);
  const { data, error } = await (previous ? update.eq(column, previous) : update.is(column, null)).select('id');
  if (error) {
    console.error('Could not record the chat email', error);
    return false;
  }
  return (data ?? []).length > 0;
}

export async function setChatStatus(id: string, status: ChatStatus): Promise<Chat | null> {
  const { data, error } = await supabase.from('match_chats').update({ status }).eq('id', id).select('*').maybeSingle();
  if (error) throw error;
  return data ? rowToChat(data as ChatRow) : null;
}

// ---------------------------------------------------------------------------
// The Rental Desk's view: every chat, with the people and the latest message.
// ---------------------------------------------------------------------------

export type DeskChat = {
  id: string;
  matchId: string;
  status: ChatStatus;
  createdAt: string;
  ownerToken: string;
  brokerToken: string;
  parties: ChatParties | null;
  messageCount: number;
  /** Messages from the owner or broker that staff haven't opened yet. */
  unread: number;
  lastMessage: ChatMessage | null;
  /** The latest message, or the opening of the chat: the list's order. */
  lastActivityAt: string;
};

/** A chat's line on a match: enough for a chip, keyed by match id. */
export type MatchChatSummary = { id: string; status: ChatStatus; messageCount: number; unread: number };

export async function listChatsForDesk(): Promise<DeskChat[]> {
  const { data: chatRows, error } = await supabase.from('match_chats').select('*').order('created_at', { ascending: false });
  if (error) throw error;
  const chats = ((chatRows ?? []) as ChatRow[]).map(rowToChat);
  if (chats.length === 0) return [];

  const [messagesResult, partiesResult] = await Promise.all([
    supabase
      .from('chat_messages')
      .select('id, chat_id, sender, body, created_at')
      .in('chat_id', chats.map((chat) => chat.id))
      .order('created_at', { ascending: true }),
    supabase
      .from('matches')
      .select(PARTIES_SELECT)
      .in('id', chats.map((chat) => chat.matchId))
  ]);
  if (messagesResult.error) throw messagesResult.error;
  if (partiesResult.error) throw partiesResult.error;

  const messagesByChat = new Map<string, ChatMessage[]>();
  for (const row of (messagesResult.data ?? []) as MessageRow[]) {
    const list = messagesByChat.get(row.chat_id) ?? [];
    list.push(rowToMessage(row));
    messagesByChat.set(row.chat_id, list);
  }
  const partiesByMatch = new Map<string, ChatParties | null>();
  for (const row of (partiesResult.data ?? []) as unknown as PartiesRow[]) {
    partiesByMatch.set(row.id, rowToParties(row));
  }

  return chats
    .map((chat) => {
      const messages = messagesByChat.get(chat.id) ?? [];
      const lastMessage = messages[messages.length - 1] ?? null;
      const seen = chat.staffSeenAt ? new Date(chat.staffSeenAt).getTime() : 0;
      return {
        id: chat.id,
        matchId: chat.matchId,
        status: chat.status,
        createdAt: chat.createdAt,
        ownerToken: chat.ownerToken,
        brokerToken: chat.brokerToken,
        parties: partiesByMatch.get(chat.matchId) ?? null,
        messageCount: messages.length,
        unread: messages.filter((message) => message.sender !== 'staff' && new Date(message.createdAt).getTime() > seen)
          .length,
        lastMessage,
        lastActivityAt: lastMessage?.createdAt ?? chat.createdAt
      };
    })
    .sort((a, b) => new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime());
}

/** Whether a match has been sent to its broker: a chat opens only then. Null when there is no such match. */
export async function isMatchSent(matchId: string): Promise<boolean | null> {
  const { data, error } = await supabase.from('matches').select('id, sent_to_broker').eq('id', matchId).maybeSingle();
  if (error) throw error;
  return data ? Boolean((data as { sent_to_broker: boolean }).sent_to_broker) : null;
}
