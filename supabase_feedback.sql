-- Supabase SQL setup for Dikta-Tor feedback collection.
-- Run this in Supabase SQL Editor.

-- Needed for gen_random_uuid()
create extension if not exists pgcrypto;

create table if not exists public.feedback_entries (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),

  -- Rating group (1_1 ... 1_5)
  rating_choice text,

  -- Problem group (2_1 ... 2_5)
  problem_choice text,

  -- Free-text feedback
  notes text,

  -- Optional metadata from client
  app_version text,
  locale text,
  user_agent text,
  client_ts timestamptz
);

alter table public.feedback_entries enable row level security;

-- Allow anonymous app users to insert feedback only.
drop policy if exists "anon_can_insert_feedback" on public.feedback_entries;
create policy "anon_can_insert_feedback"
on public.feedback_entries
for insert
to anon, authenticated
with check (true);

-- Do not expose feedback rows to anonymous users.
drop policy if exists "no_anon_select_feedback" on public.feedback_entries;
create policy "no_anon_select_feedback"
on public.feedback_entries
for select
to anon, authenticated
using (false);

create index if not exists feedback_entries_created_at_idx
  on public.feedback_entries (created_at desc);

create index if not exists feedback_entries_rating_choice_idx
  on public.feedback_entries (rating_choice);

create index if not exists feedback_entries_problem_choice_idx
  on public.feedback_entries (problem_choice);
