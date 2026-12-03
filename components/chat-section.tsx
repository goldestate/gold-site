'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SiteCopy } from '@/lib/site-content';
import type { ChatMessage } from '@/lib/chat-store';
import { CHAT_MESSAGE_MAX, cleanChatMessage, findContactDetails } from '@/lib/chat-guard';
import { formatCairoMessageTime } from '@/lib/cairo-time';
import { Link } from '@/i18n/navigation';
import { GMark } from './gmark';
import { ArrowIcon, SectionTitle, SurfaceShell } from './section-ui';

export type ChatPageState =
  | { kind: 'invalid' }
  | {
      kind: 'chat';
      side: 'owner' | 'broker';
      status: 'open' | 'closed';
      /** The other side's first name, or empty when there isn't a usable one. */
      otherName: string;
      /** "Apartment — New Cairo · EGP 25,000", in the page's language. */
      unit: string;
      referenceCode: string;
      messages: ChatMessage[];
    };

/** How often an open page asks for new messages. Paused while the tab is hidden. */
const POLL_MS = 8000;

const cardClass =
  'rounded-[1.5rem] bg-[#1B1718] p-5 shadow-[0_30px_70px_-35px_rgba(0,0,0,0.7)] ring-1 ring-white/10 sm:p-7';

function byTime(a: ChatMessage, b: ChatMessage) {
  return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
}

/** Fills "{reference}" with the code, kept left-to-right inside Arabic. */
function withReference(template: string, code: string) {
  const [before, after = ''] = template.split('{reference}');
  return (
    <>
      {before}
      <span dir="ltr">{code}</span>
      {after}
    </>
  );
}

export function ChatSection({
  copy,
  locale,
  token,
  state
}: {
  copy: SiteCopy['chatPage'];
  locale: 'en' | 'ar';
  token: string;
  state: ChatPageState;
}) {
  const isRtl = locale === 'ar';
  // Arabic gets no capitals or letter-spacing: spacing breaks the joined letters.
  const eyebrowClass = isRtl
    ? 'text-sm text-[rgba(217,179,85,0.9)]'
    : 'font-serif text-xs uppercase tracking-[0.4em] text-[rgba(217,179,85,0.9)]';
  const buttonText = isRtl ? 'text-base' : 'text-sm uppercase tracking-[0.2em]';

  const shell = (title: string, intro: string | undefined, content: React.ReactNode) => (
    <SurfaceShell variant="spotlight" className="px-4 pb-20 pt-32 sm:px-6 sm:pt-36 lg:px-8">
      <GMark tone="gold" size={560} className={`-bottom-24 opacity-[0.05] ${isRtl ? '-right-24' : '-left-24'}`} />
      <div className="relative mx-auto max-w-3xl">
        <SectionTitle eyebrow={copy.eyebrow} title={title} intro={intro} isRtl={isRtl} />
        <div className="mt-10">{content}</div>
      </div>
    </SurfaceShell>
  );

  if (state.kind === 'invalid') {
    return shell(
      copy.invalidTitle,
      undefined,
      <div className={`${cardClass} py-10 text-center`}>
        <p className="mx-auto max-w-md text-sm leading-7 text-white/[0.74]">{copy.invalidBody}</p>
        <div className="mt-8">
          <Link
            href="/"
            className={`btn-gold inline-flex h-12 items-center gap-3 rounded-full px-8 font-medium ${buttonText}`}
          >
            {copy.backHome}
            <ArrowIcon rtl={isRtl} />
          </Link>
        </div>
      </div>
    );
  }

  return shell(
    state.side === 'owner' ? copy.titleOwner : copy.titleBroker,
    copy.intro,
    <ChatThread copy={copy} locale={locale} token={token} state={state} eyebrowClass={eyebrowClass} buttonText={buttonText} />
  );
}

function ChatThread({
  copy,
  locale,
  token,
  state,
  eyebrowClass,
  buttonText
}: {
  copy: SiteCopy['chatPage'];
  locale: 'en' | 'ar';
  token: string;
  state: Extract<ChatPageState, { kind: 'chat' }>;
  eyebrowClass: string;
  buttonText: string;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>(state.messages);
  const [status, setStatus] = useState(state.status);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const listRef = useRef<HTMLOListElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const latest = useRef<string | undefined>(state.messages[state.messages.length - 1]?.createdAt);
  const loading = useRef(false);
  /** Scroll to the newest message on the next render: on load, on sending, and when already at the bottom. */
  const stickToBottom = useRef(true);

  const otherRole = state.side === 'owner' ? copy.brokerRole : copy.ownerRole;
  const otherLabel = state.otherName || otherRole;

  const merge = useCallback((incoming: ChatMessage[]) => {
    if (incoming.length === 0) return;
    setMessages((current) => {
      const known = new Set(current.map((message) => message.id));
      const added = incoming.filter((message) => !known.has(message.id));
      if (added.length === 0) return current;
      const next = [...current, ...added].sort(byTime);
      latest.current = next[next.length - 1]?.createdAt;
      return next;
    });
  }, []);

  const refresh = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      const after = latest.current ? `?after=${encodeURIComponent(latest.current)}` : '';
      const response = await fetch(`/api/chat/${token}${after}`, { cache: 'no-store' });
      if (!response.ok) return;
      const data = (await response.json()) as { status: 'open' | 'closed'; messages: ChatMessage[] };
      const list = listRef.current;
      if (list) stickToBottom.current = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
      merge(data.messages);
      setStatus(data.status);
    } catch {
      // Offline for a moment: the next check catches up.
    } finally {
      loading.current = false;
    }
  }, [merge, token]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && stickToBottom.current) list.scrollTop = list.scrollHeight;
    stickToBottom.current = false;
  }, [messages]);

  const send = async () => {
    if (busy) return;
    const body = cleanChatMessage(draft);
    setError('');
    if (!body) return setError(copy.errorEmpty);
    if (body.length > CHAT_MESSAGE_MAX) return setError(copy.errorLong);
    if (findContactDetails(body)) {
      setError(copy.errorContact);
      inputRef.current?.focus();
      return;
    }

    setBusy(true);
    try {
      const response = await fetch(`/api/chat/${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body })
      });
      const data = (await response.json().catch(() => null)) as { message?: ChatMessage; reason?: string } | null;
      if (response.ok && data?.message) {
        stickToBottom.current = true;
        merge([data.message]);
        setDraft('');
        return;
      }
      if (data?.reason === 'closed') setStatus('closed');
      else if (data?.reason === 'contact') setError(copy.errorContact);
      else if (data?.reason === 'empty') setError(copy.errorEmpty);
      else if (data?.reason === 'long') setError(copy.errorLong);
      else if (response.status === 429) setError(copy.errorTooMany);
      else setError(copy.errorGeneric);
    } catch {
      setError(copy.errorGeneric);
    } finally {
      setBusy(false);
    }
  };

  const senderLabel = (message: ChatMessage) =>
    message.sender === state.side ? copy.you : message.sender === 'staff' ? copy.gold : otherLabel;

  return (
    <div className="space-y-5">
      <div className={`${cardClass} grid gap-5 sm:grid-cols-2`}>
        <div>
          <div className={eyebrowClass}>{copy.unitLabel}</div>
          <p className="mt-2 text-white">{state.unit}</p>
          {state.referenceCode ? (
            <p className="mt-1 text-sm text-white/55">{withReference(copy.requestLabel, state.referenceCode)}</p>
          ) : null}
        </div>
        <div>
          <div className={eyebrowClass}>{copy.withLabel}</div>
          <p className="mt-2 text-white">
            {otherLabel}
            {state.otherName ? <span className="text-white/55"> · {otherRole}</span> : null}
          </p>
        </div>
      </div>

      <div className={cardClass}>
        {messages.length === 0 ? (
          <p className="py-6 text-center text-sm leading-7 text-white/60">{copy.empty}</p>
        ) : null}
        <ol
          ref={listRef}
          role="log"
          aria-label={copy.eyebrow}
          className={`max-h-[60vh] space-y-3 overflow-y-auto overscroll-contain ${messages.length === 0 ? 'hidden' : ''}`}
        >
          {messages.map((message) => {
            const mine = message.sender === state.side;
            const staff = message.sender === 'staff';
            return (
              <li key={message.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[85%] rounded-[1.1rem] px-4 py-3 ring-1 ${
                    mine
                      ? 'bg-[rgba(217,179,85,0.14)] ring-[rgba(217,179,85,0.3)]'
                      : staff
                        ? 'bg-white/[0.04] ring-[rgba(217,179,85,0.55)]'
                        : 'bg-white/[0.07] ring-white/10'
                  }`}
                >
                  <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-white/45">
                    <span className={`font-semibold ${staff ? 'text-[#D9B355]' : 'text-white/75'}`}>{senderLabel(message)}</span>
                    <time dateTime={message.createdAt}>{formatCairoMessageTime(message.createdAt, locale)}</time>
                  </div>
                  <p dir="auto" className="mt-1 whitespace-pre-wrap break-words leading-7 text-white/90">
                    {message.body}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      {status === 'closed' ? (
        <div className="rounded-[1.25rem] border border-white/15 bg-white/[0.04] px-5 py-4">
          <p className="text-white">{copy.closedTitle}</p>
          <p className="mt-1 text-sm leading-6 text-white/60">{copy.closedBody}</p>
        </div>
      ) : (
        <form
          className={cardClass}
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <label htmlFor="chat-message" className="text-sm text-white/75">
            {copy.messageLabel}
          </label>
          <textarea
            id="chat-message"
            ref={inputRef}
            dir="auto"
            rows={3}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              // Enter is a new line on phones; Ctrl/Cmd + Enter sends on a keyboard.
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void send();
              }
            }}
            placeholder={copy.placeholder}
            aria-invalid={error ? true : undefined}
            aria-describedby="chat-note"
            className="mt-2 block w-full resize-y rounded-[0.9rem] border border-white/15 bg-white/[0.06] px-4 py-3 text-base leading-7 text-white outline-none transition placeholder:text-white/30 focus:border-[rgba(217,179,85,0.6)] focus:bg-white/[0.09]"
          />
          {error ? (
            <p role="alert" className="mt-3 text-sm leading-6 text-red-300">
              {error}
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p id="chat-note" className="text-xs leading-5 text-white/50">
              {copy.privacyNote}
            </p>
            <button
              type="submit"
              disabled={busy}
              className={`btn-gold inline-flex h-12 w-full items-center justify-center gap-3 rounded-full px-8 font-medium disabled:opacity-60 sm:w-auto ${buttonText}`}
            >
              {busy ? copy.sending : copy.send}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
