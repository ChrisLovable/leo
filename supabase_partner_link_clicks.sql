-- Clicks on myAIpartner footer logo (logged via POST /api/track/partner-link). Service role only; no anon policies.

create extension if not exists pgcrypto;

create table if not exists public.partner_link_clicks (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  slug text not null default 'footer_logo',
  user_agent text
);

create index if not exists partner_link_clicks_created_at_idx
  on public.partner_link_clicks (created_at desc);

alter table public.partner_link_clicks enable row level security;
