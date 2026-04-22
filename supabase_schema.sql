-- Dikta-Tor Supabase schema (run in Supabase → SQL Editor).
-- Fixes PGRST205 "Could not find the table ... in the schema cache" when tables are missing.

create extension if not exists "pgcrypto";

-- Partner logo / footer link tracking (POST from /api/track/partner-link)
create table if not exists public.partner_link_clicks (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  user_agent text,
  created_at timestamptz not null default now()
);

create index if not exists partner_link_clicks_created_at_idx
  on public.partner_link_clicks (created_at desc);

alter table public.partner_link_clicks enable row level security;

drop policy if exists "block_public_partner_link_clicks" on public.partner_link_clicks;
create policy "block_public_partner_link_clicks"
on public.partner_link_clicks
for all
to anon, authenticated
using (false)
with check (false);

-- Structured feedback (POST from /api/feedback)
create table if not exists public.feedback_entries (
  id uuid primary key default gen_random_uuid(),
  rating_choice text,
  problem_choice text,
  notes text,
  locale text,
  user_agent text,
  client_ts timestamptz,
  created_at timestamptz not null default now()
);

alter table public.feedback_entries enable row level security;

drop policy if exists "block_public_feedback_entries" on public.feedback_entries;
create policy "block_public_feedback_entries"
on public.feedback_entries
for all
to anon, authenticated
using (false)
with check (false);

-- Free-form feedback (POST from /api/feedback/freeform)
create table if not exists public.feedback_freeform (
  id uuid primary key default gen_random_uuid(),
  body_raw text not null,
  body_formatted text,
  locale text,
  user_agent text,
  client_ts timestamptz,
  created_at timestamptz not null default now()
);

alter table public.feedback_freeform enable row level security;

drop policy if exists "block_public_feedback_freeform" on public.feedback_freeform;
create policy "block_public_feedback_freeform"
on public.feedback_freeform
for all
to anon, authenticated
using (false)
with check (false);

-- Historical usage (RPC from Node; admin dashboard reads this table)
create table if not exists public.dikta_usage_daily (
  day date not null,
  route_key text not null,
  hits bigint not null default 0,
  unique_visitors bigint not null default 0,
  openai_requests bigint not null default 0,
  openai_tokens bigint not null default 0,
  elevenlabs_requests bigint not null default 0,
  elevenlabs_audio_bytes bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (day, route_key)
);

create table if not exists public.dikta_unique_visitors_daily (
  day date not null,
  route_key text not null,
  visitor_id text not null,
  created_at timestamptz not null default now(),
  primary key (day, route_key, visitor_id)
);

alter table public.dikta_usage_daily enable row level security;
alter table public.dikta_unique_visitors_daily enable row level security;

drop policy if exists "no_anon_select_dikta_usage_daily" on public.dikta_usage_daily;
create policy "no_anon_select_dikta_usage_daily"
on public.dikta_usage_daily
for select
to anon, authenticated
using (false);

drop policy if exists "no_anon_select_dikta_unique_visitors_daily" on public.dikta_unique_visitors_daily;
create policy "no_anon_select_dikta_unique_visitors_daily"
on public.dikta_unique_visitors_daily
for select
to anon, authenticated
using (false);

drop policy if exists "service_can_write_dikta_usage_daily" on public.dikta_usage_daily;
create policy "service_can_write_dikta_usage_daily"
on public.dikta_usage_daily
for all
to authenticated
using (true)
with check (true);

drop policy if exists "service_can_write_dikta_unique_visitors_daily" on public.dikta_unique_visitors_daily;
create policy "service_can_write_dikta_unique_visitors_daily"
on public.dikta_unique_visitors_daily
for all
to authenticated
using (true)
with check (true);

create or replace function public.dikta_log_usage_hit(route_key text, visitor_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  d date := (now() at time zone 'utc')::date;
begin
  insert into public.dikta_unique_visitors_daily(day, route_key, visitor_id)
  values (d, route_key, visitor_id)
  on conflict do nothing;

  insert into public.dikta_usage_daily(day, route_key, hits, unique_visitors, updated_at)
  values (
    d,
    route_key,
    1,
    (select count(*) from public.dikta_unique_visitors_daily uv where uv.day = d and uv.route_key = route_key),
    now()
  )
  on conflict (day, route_key) do update
    set hits = public.dikta_usage_daily.hits + 1,
        unique_visitors = (select count(*) from public.dikta_unique_visitors_daily uv where uv.day = d and uv.route_key = route_key),
        updated_at = now();
end;
$$;

create or replace function public.dikta_log_ai_usage(
  route_key text,
  openai_requests_inc bigint,
  openai_tokens_inc bigint,
  elevenlabs_requests_inc bigint,
  elevenlabs_audio_bytes_inc bigint
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  d date := (now() at time zone 'utc')::date;
begin
  insert into public.dikta_usage_daily(
    day,
    route_key,
    hits,
    unique_visitors,
    openai_requests,
    openai_tokens,
    elevenlabs_requests,
    elevenlabs_audio_bytes,
    updated_at
  )
  values (d, route_key, 0, 0, openai_requests_inc, openai_tokens_inc, elevenlabs_requests_inc, elevenlabs_audio_bytes_inc, now())
  on conflict (day, route_key) do update
    set openai_requests = public.dikta_usage_daily.openai_requests + openai_requests_inc,
        openai_tokens = public.dikta_usage_daily.openai_tokens + openai_tokens_inc,
        elevenlabs_requests = public.dikta_usage_daily.elevenlabs_requests + elevenlabs_requests_inc,
        elevenlabs_audio_bytes = public.dikta_usage_daily.elevenlabs_audio_bytes + elevenlabs_audio_bytes_inc,
        updated_at = now();
end;
$$;

revoke all on function public.dikta_log_usage_hit(text, text) from public;
revoke all on function public.dikta_log_ai_usage(text, bigint, bigint, bigint, bigint) from public;
grant execute on function public.dikta_log_usage_hit(text, text) to service_role, authenticated;
grant execute on function public.dikta_log_ai_usage(text, bigint, bigint, bigint, bigint) to service_role, authenticated;

create index if not exists dikta_usage_daily_day_idx on public.dikta_usage_daily (day desc);
create index if not exists dikta_unique_visitors_daily_day_idx on public.dikta_unique_visitors_daily (day desc);
