-- Owner–broker chat. Run in the Supabase SQL editor. Additive, safe to re-run,
-- and independent of 012. Until it runs, the Rental Desk works as before and
-- shows no chats.
--
-- A match gets one chat when staff mark it sent. The owner and the broker each
-- get their own private link (a random token), so the chat page knows who is
-- writing without an account, and neither ever sees the other's phone or email.
-- Staff read every chat on the Rental Desk and can write in as GOLD.

create table if not exists public.match_chats (
  id uuid primary key default gen_random_uuid(),
  -- One chat per match; it goes when the match goes (deleting a request or listing).
  match_id uuid not null unique references public.matches (id) on delete cascade,
  -- Each side's link secret. Random and unguessable.
  owner_token text not null unique,
  broker_token text not null unique,
  status text not null default 'open',
  -- Last time each side had the chat open: no email while they are on it.
  owner_seen_at timestamptz,
  broker_seen_at timestamptz,
  staff_seen_at timestamptz,
  -- Last time each side was emailed about a new message: at most one per 15 minutes.
  owner_notified_at timestamptz,
  broker_notified_at timestamptz,
  created_at timestamptz not null default now(),
  constraint match_chats_status_values check (status in ('open', 'closed'))
);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.match_chats (id) on delete cascade,
  -- 'staff' is GOLD writing from the Rental Desk.
  sender text not null,
  body text not null,
  created_at timestamptz not null default now(),
  constraint chat_messages_sender_values check (sender in ('owner', 'broker', 'staff')),
  constraint chat_messages_body_length check (char_length(body) between 1 and 2000)
);

create index if not exists chat_messages_chat_idx on public.chat_messages (chat_id, created_at);

-- Same posture as every other table: the server reads and writes with the
-- service role, and nothing is reachable with the public key.
alter table public.match_chats enable row level security;
alter table public.chat_messages enable row level security;

-- CHECK after running: should return 2.
-- select count(*) from information_schema.tables
-- where table_schema = 'public' and table_name in ('match_chats', 'chat_messages');
