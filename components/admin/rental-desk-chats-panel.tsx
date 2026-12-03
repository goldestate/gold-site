'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ChatMessage, ChatStatus, DeskChat } from '@/lib/chat-store';
import { adminFetch } from '@/lib/admin-fetch';
import { formatCairoDateTime } from '@/lib/cairo-time';
import { formatPrice } from '@/lib/format-price';
import { locationLabel } from '@/lib/property-taxonomy';
import { rentalPropertyTypeLabel } from '@/lib/rental-taxonomy';
import { Chevron, ShowMoreButton, useShowMore } from './collapsible-section';

const SITE = 'https://gold-eg.com';
/** An open thread checks for new messages this often. */
const POLL_MS = 10000;
/** Most recent first; older chats wait behind "Show more". */
const FIRST_CHATS = 5;

function preview(body: string): string {
  const line = body.replace(/\s+/g, ' ').trim();
  return line.length > 140 ? `${line.slice(0, 140)}…` : line;
}

function CopyLink({ label, token }: { label: string; token: string }) {
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${SITE}/en/chat/${token}`);
      setCopied('yes');
    } catch {
      setCopied('failed');
    }
    setTimeout(() => setCopied(null), 2500);
  };
  return (
    <button
      type="button"
      onClick={copy}
      className="min-h-[40px] whitespace-nowrap rounded-full border border-white/15 px-4 text-[11px] uppercase tracking-[0.12em] text-white/60 transition hover:text-white"
    >
      {copied === 'yes' ? 'Copied' : copied === 'failed' ? 'Copy failed' : label}
    </button>
  );
}

/**
 * One owner–broker chat: who and what at a glance, the latest message, and
 * the whole thread on demand, where staff can write in as GOLD, close the chat,
 * or copy a side's link to send on WhatsApp.
 */
function ChatCard({ chat }: { chat: DeskChat }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [status, setStatus] = useState<ChatStatus>(chat.status);
  const [unread, setUnread] = useState(chat.unread);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState<'send' | 'status' | null>(null);
  const [error, setError] = useState('');
  const listRef = useRef<HTMLOListElement>(null);
  const loading = useRef(false);

  const parties = chat.parties;
  const lastMessage = messages ? messages[messages.length - 1] ?? null : chat.lastMessage;
  const count = messages ? messages.length : chat.messageCount;

  const senderLabel = (message: ChatMessage) => {
    if (message.sender === 'staff') return 'GOLD';
    if (message.sender === 'owner') return parties?.inHouse ? 'Owner (GOLD)' : `Owner · ${parties?.owner.name ?? ''}`;
    return `Broker · ${parties?.broker.name ?? ''}`;
  };

  const load = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    const result = await adminFetch<{ status: ChatStatus; messages: ChatMessage[] }>(`/api/rental-desk/chats/${chat.id}`);
    loading.current = false;
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setMessages(result.data.messages);
    setStatus(result.data.status);
    setUnread(0);
  }, [chat.id]);

  useEffect(() => {
    if (!open) return;
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [open, load]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages?.length, open]);

  const send = async () => {
    const body = draft.trim();
    if (!body) return setError('Write a message first.');
    setBusy('send');
    setError('');
    const result = await adminFetch<{ message: ChatMessage }>(`/api/rental-desk/chats/${chat.id}`, {
      method: 'POST',
      body: { body }
    });
    setBusy(null);
    if (!result.ok) return setError(result.error);
    setMessages((current) => [...(current ?? []), result.data.message]);
    setDraft('');
  };

  const changeStatus = async (next: ChatStatus) => {
    setBusy('status');
    setError('');
    const result = await adminFetch(`/api/rental-desk/chats/${chat.id}`, { method: 'PATCH', body: { status: next } });
    setBusy(null);
    if (result.ok) setStatus(next);
    else setError(result.error);
  };

  return (
    <div id={`chat-${chat.id}`} className="scroll-mt-6 rounded-[1.5rem] border border-white/10 bg-white/5 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-serif text-xs uppercase tracking-[0.3em] text-[rgba(217,179,85,0.9)]">
            {parties ? parties.referenceCode : 'Chat'}
          </div>
          {parties ? (
            <div className="mt-1 text-white">
              {rentalPropertyTypeLabel(parties.propertyType, 'en')} · {locationLabel(parties.location, 'en')}
              {parties.price > 0 ? ` · ${formatPrice(parties.price, 'en')}` : ''}
            </div>
          ) : null}
          {parties ? (
            <div className="mt-1 space-y-0.5 text-xs text-white/55">
              <div>
                Owner:{' '}
                {parties.inHouse ? (
                  'GOLD (own unit)'
                ) : (
                  <>
                    {parties.owner.name}{' '}
                    <a href={`tel:${parties.owner.phone}`} className="hover:text-[#D9B355]">
                      ({parties.owner.phone})
                    </a>
                  </>
                )}
              </div>
              <div>
                Broker: {parties.broker.name}
                {parties.broker.company ? `, ${parties.broker.company}` : ''}{' '}
                <a href={`tel:${parties.broker.phone}`} className="hover:text-[#D9B355]">
                  ({parties.broker.phone})
                </a>
              </div>
            </div>
          ) : null}
        </div>
        <div className="flex flex-col items-end gap-2">
          <span
            className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.12em] ${
              status === 'open' ? 'bg-[rgba(90,200,120,0.15)] text-[#7ED9A0]' : 'bg-white/10 text-white/45'
            }`}
          >
            {status === 'open' ? 'Open' : 'Closed'}
          </span>
          {unread > 0 ? (
            <span className="whitespace-nowrap rounded-full bg-[rgba(217,179,85,0.18)] px-3 py-1 text-xs font-semibold uppercase tracking-[0.12em] text-[#D9B355]">
              {unread} new
            </span>
          ) : null}
        </div>
      </div>

      {lastMessage && !open ? (
        <p className="mt-3 text-sm text-white/70">
          <span className="text-white/45">{senderLabel(lastMessage)}:</span> <span dir="auto">{preview(lastMessage.body)}</span>
          <span className="ms-2 text-xs text-white/35">{formatCairoDateTime(lastMessage.createdAt)}</span>
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          aria-expanded={open}
          className="inline-flex min-h-[44px] items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-white/70 transition hover:text-white"
        >
          {open ? 'Hide chat' : count === 0 ? 'Open chat · no messages yet' : `Show chat (${count})`}
          <Chevron open={open} className="h-4 w-4" />
        </button>
        <div className="flex flex-wrap gap-2">
          {parties && !parties.inHouse ? <CopyLink label="Copy owner link" token={chat.ownerToken} /> : null}
          <CopyLink label="Copy broker link" token={chat.brokerToken} />
        </div>
      </div>

      {open ? (
        <div className="mt-3 space-y-3">
          {messages === null ? (
            <p className="text-sm text-white/45">Loading…</p>
          ) : messages.length === 0 ? (
            <p className="text-sm text-white/45">No messages yet.</p>
          ) : (
            <ol ref={listRef} className="max-h-[28rem] space-y-2 overflow-y-auto overscroll-contain rounded-[1rem] bg-black/20 p-3">
              {messages.map((message) => (
                <li
                  key={message.id}
                  className={`rounded-[0.9rem] px-3 py-2 ${
                    message.sender === 'staff' ? 'bg-[rgba(217,179,85,0.12)]' : 'bg-white/[0.05]'
                  }`}
                >
                  <div className="flex flex-wrap items-baseline gap-x-2 text-xs">
                    <span className={message.sender === 'staff' ? 'font-semibold text-[#D9B355]' : 'font-semibold text-white/75'}>
                      {senderLabel(message)}
                    </span>
                    <span className="text-white/35">{formatCairoDateTime(message.createdAt)}</span>
                  </div>
                  <p dir="auto" className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-white/85">
                    {message.body}
                  </p>
                </li>
              ))}
            </ol>
          )}

          {status === 'open' ? (
            <div>
              <label htmlFor={`reply-${chat.id}`} className="text-xs uppercase tracking-[0.14em] text-white/50">
                Write as GOLD (both sides see it)
              </label>
              <textarea
                id={`reply-${chat.id}`}
                dir="auto"
                rows={2}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                className="mt-2 block w-full resize-y rounded-[0.9rem] border border-white/15 bg-white/[0.06] px-4 py-3 text-sm text-white outline-none transition placeholder:text-white/30 focus:border-[rgba(217,179,85,0.6)]"
                placeholder="Message to the owner and broker"
              />
            </div>
          ) : (
            <p className="text-sm text-white/50">Closed: the owner and broker can read it but not write.</p>
          )}

          {error ? <p className="text-sm text-red-300">{error}</p> : null}

          <div className="flex flex-wrap gap-2">
            {status === 'open' ? (
              <>
                <button
                  type="button"
                  onClick={send}
                  disabled={busy !== null}
                  className="btn-gold min-h-[44px] rounded-full px-5 text-xs font-semibold uppercase tracking-[0.14em] disabled:opacity-60"
                >
                  {busy === 'send' ? 'Sending...' : 'Send as GOLD'}
                </button>
                <button
                  type="button"
                  onClick={() => changeStatus('closed')}
                  disabled={busy !== null}
                  className="min-h-[44px] rounded-full border border-white/15 px-5 text-xs font-semibold uppercase tracking-[0.14em] text-white/70 transition hover:text-white disabled:opacity-60"
                >
                  {busy === 'status' ? 'Closing...' : 'Close chat'}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => changeStatus('open')}
                disabled={busy !== null}
                className="min-h-[44px] rounded-full border border-white/15 px-5 text-xs font-semibold uppercase tracking-[0.14em] text-white/70 transition hover:text-white disabled:opacity-60"
              >
                {busy === 'status' ? 'Reopening...' : 'Reopen chat'}
              </button>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function RentalDeskChatsPanel({ chats }: { chats: DeskChat[] }) {
  const shown = useShowMore(chats, FIRST_CHATS);

  if (chats.length === 0) {
    return (
      <div className="rounded-[1.5rem] border border-white/10 bg-white/5 p-10 text-center text-white/60">
        No chats yet. A chat opens when you mark a match as sent.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {shown.visible.map((chat) => (
        <ChatCard key={chat.id} chat={chat} />
      ))}
      {shown.canToggle ? <ShowMoreButton hidden={shown.hidden} all={shown.all} onClick={shown.toggle} noun="chats" /> : null}
    </div>
  );
}
