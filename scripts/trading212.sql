create table if not exists public.trading212_accounts (
  user_id uuid primary key references public.users(id) on delete cascade,
  credentials text not null,
  snapshot jsonb not null,
  synced_at timestamptz not null,
  failed boolean not null default false
);
alter table public.trading212_accounts enable row level security;
