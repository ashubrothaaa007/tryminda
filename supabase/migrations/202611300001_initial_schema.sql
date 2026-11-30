-- MINDA Supabase PostgreSQL Schema & Row-Level Security Policies
-- Supports normalized learner profiles, language preferences, missions, inventory,
-- achievements, learning streaks, sessions, and NPC conversation history.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. Core tables
-- ---------------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Explorer' check (char_length(display_name) between 1 and 80),
  avatar_url text,
  native_lang text not null default 'en' check (native_lang in ('en', 'ml', 'ta', 'hi', 'te', 'kn', 'bn', 'ja', 'fr', 'es')),
  target_lang text not null default 'ml' check (target_lang in ('en', 'ml', 'ta', 'hi', 'te', 'kn', 'bn', 'ja', 'fr', 'es')),
  difficulty text not null default 'beginner' check (difficulty in ('beginner', 'basic', 'intermediate', 'advanced')),
  region_id text not null default 'kerala',
  onboarded boolean not null default false,
  guest_migrated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.language_preferences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  native_lang text not null default 'en' check (native_lang in ('en', 'ml', 'ta', 'hi', 'te', 'kn', 'bn', 'ja', 'fr', 'es')),
  target_lang text not null default 'ml' check (target_lang in ('en', 'ml', 'ta', 'hi', 'te', 'kn', 'bn', 'ja', 'fr', 'es')),
  difficulty text not null default 'beginner' check (difficulty in ('beginner', 'basic', 'intermediate', 'advanced')),
  conversation_mode text not null default 'beginner' check (conversation_mode in ('beginner', 'guided', 'immersive')),
  voice_rate numeric(3,2) not null default 0.90 check (voice_rate between 0.50 and 2.00),
  volume numeric(3,2) not null default 0.70 check (volume between 0.00 and 1.00),
  mouse_sensitivity numeric(3,2) not null default 1.00 check (mouse_sensitivity between 0.30 and 2.50),
  show_translation boolean not null default true,
  show_romanization boolean not null default true,
  graphics_quality text not null default 'medium' check (graphics_quality in ('low', 'medium', 'high')),
  time_mode text not null default 'auto' check (time_mode in ('auto', 'day', 'dusk', 'night')),
  updated_at timestamptz not null default now()
);

create table if not exists public.player_progress (
  user_id uuid primary key references auth.users(id) on delete cascade,
  xp integer not null default 0 check (xp >= 0),
  coins integer not null default 40 check (coins >= 0),
  hint_tokens integer not null default 3 check (hint_tokens >= 0),
  visited_locations text[] not null default '{}',
  learned_words text[] not null default '{}',
  vocabulary jsonb not null default '{}'::jsonb,
  unit_progress jsonb not null default '{}'::jsonb,
  scores jsonb not null default '[]'::jsonb,
  tracked_mission_id text,
  equipped_outfit text,
  equipped_minu_scarf text,
  daily_date text,
  daily_done text[] not null default '{}',
  conversation_path_day integer not null default 1 check (conversation_path_day >= 1),
  conversation_path_date text,
  conversation_path_count integer not null default 0 check (conversation_path_count >= 0),
  conversation_path_last_completed_date text,
  completed_conversation_days integer[] not null default '{}',
  client_updated_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.mission_progress (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  mission_id text not null,
  status text not null default 'completed' check (status in ('in_progress', 'completed')),
  best_score integer not null default 0 check (best_score between 0 and 100),
  attempts integer not null default 1 check (attempts >= 1),
  reward_granted boolean not null default false,
  xp_awarded integer not null default 0 check (xp_awarded >= 0),
  coins_awarded integer not null default 0 check (coins_awarded >= 0),
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (user_id, mission_id)
);

create table if not exists public.player_inventory (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id text not null,
  item_type text not null default 'cosmetic',
  equipped boolean not null default false,
  acquired_at timestamptz not null default now(),
  unique (user_id, item_id)
);

create table if not exists public.player_achievements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  achievement_id text not null,
  unlocked_at timestamptz not null default now(),
  unique (user_id, achievement_id)
);

create table if not exists public.learning_streaks (
  user_id uuid primary key references auth.users(id) on delete cascade,
  current_streak integer not null default 0 check (current_streak >= 0),
  best_streak integer not null default 0 check (best_streak >= 0),
  last_active_date text,
  daily_log jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.learning_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  mission_id text,
  npc_id text,
  language text not null default 'ml',
  turns_count integer not null default 0 check (turns_count >= 0),
  average_score integer check (average_score is null or (average_score between 0 and 100)),
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  completed boolean not null default false,
  started_at timestamptz not null default now(),
  ended_at timestamptz
);

create table if not exists public.conversation_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  client_turn_id text not null,
  session_id uuid references public.learning_sessions(id) on delete set null,
  npc_id text not null,
  npc_name text not null,
  mission_id text,
  step_index integer not null default 0 check (step_index >= 0),
  npc_prompt text not null,
  user_transcript text not null,
  expected_response text,
  score integer not null check (score between 0 and 100),
  xp_awarded integer not null default 0 check (xp_awarded >= 0),
  passed boolean not null default false,
  provider text,
  feedback text,
  created_at timestamptz not null default now(),
  unique (user_id, client_turn_id)
);

-- ---------------------------------------------------------------------------
-- 2. Indexes for common query paths
-- ---------------------------------------------------------------------------

create index if not exists idx_mission_progress_user_status
  on public.mission_progress (user_id, status);

create index if not exists idx_player_inventory_user_item
  on public.player_inventory (user_id, item_id);

create index if not exists idx_player_achievements_user
  on public.player_achievements (user_id);

create index if not exists idx_learning_sessions_user_started
  on public.learning_sessions (user_id, started_at desc);

create index if not exists idx_conversation_history_user_created
  on public.conversation_history (user_id, created_at desc);

create index if not exists idx_conversation_history_user_npc
  on public.conversation_history (user_id, npc_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 3. Automatic timestamp and new-user provisioning triggers
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists trg_language_preferences_updated_at on public.language_preferences;
create trigger trg_language_preferences_updated_at
  before update on public.language_preferences
  for each row execute function public.set_updated_at();

drop trigger if exists trg_player_progress_updated_at on public.player_progress;
create trigger trg_player_progress_updated_at
  before update on public.player_progress
  for each row execute function public.set_updated_at();

drop trigger if exists trg_mission_progress_updated_at on public.mission_progress;
create trigger trg_mission_progress_updated_at
  before update on public.mission_progress
  for each row execute function public.set_updated_at();

drop trigger if exists trg_learning_streaks_updated_at on public.learning_streaks;
create trigger trg_learning_streaks_updated_at
  before update on public.learning_streaks
  for each row execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), nullif(trim(new.raw_user_meta_data ->> 'name'), ''), 'Traveler')
  )
  on conflict (id) do nothing;

  insert into public.language_preferences (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  insert into public.player_progress (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  insert into public.learning_streaks (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- 4. Row-Level Security (RLS) policies
-- Progression tables forbid direct client writes to prevent XP/coin/reward
-- tampering; authoritative mutations flow through the sync-progress Edge
-- Function running with service_role privileges and server-side validation.
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.language_preferences enable row level security;
alter table public.player_progress enable row level security;
alter table public.mission_progress enable row level security;
alter table public.player_inventory enable row level security;
alter table public.player_achievements enable row level security;
alter table public.learning_streaks enable row level security;
alter table public.learning_sessions enable row level security;
alter table public.conversation_history enable row level security;

-- profiles: owner read & profile fields update
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles for select
  using (auth.uid() = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles for insert
  with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- language_preferences: owner read & write
drop policy if exists "language_preferences_select_own" on public.language_preferences;
create policy "language_preferences_select_own"
  on public.language_preferences for select
  using (auth.uid() = user_id);

drop policy if exists "language_preferences_insert_own" on public.language_preferences;
create policy "language_preferences_insert_own"
  on public.language_preferences for insert
  with check (auth.uid() = user_id);

drop policy if exists "language_preferences_update_own" on public.language_preferences;
create policy "language_preferences_update_own"
  on public.language_preferences for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Read-only client access on server-validated progression tables
drop policy if exists "player_progress_select_own" on public.player_progress;
create policy "player_progress_select_own"
  on public.player_progress for select
  using (auth.uid() = user_id);

drop policy if exists "mission_progress_select_own" on public.mission_progress;
create policy "mission_progress_select_own"
  on public.mission_progress for select
  using (auth.uid() = user_id);

drop policy if exists "player_inventory_select_own" on public.player_inventory;
create policy "player_inventory_select_own"
  on public.player_inventory for select
  using (auth.uid() = user_id);

drop policy if exists "player_achievements_select_own" on public.player_achievements;
create policy "player_achievements_select_own"
  on public.player_achievements for select
  using (auth.uid() = user_id);

drop policy if exists "learning_streaks_select_own" on public.learning_streaks;
create policy "learning_streaks_select_own"
  on public.learning_streaks for select
  using (auth.uid() = user_id);

-- learning_sessions: owner read/insert/update
drop policy if exists "learning_sessions_select_own" on public.learning_sessions;
create policy "learning_sessions_select_own"
  on public.learning_sessions for select
  using (auth.uid() = user_id);

drop policy if exists "learning_sessions_insert_own" on public.learning_sessions;
create policy "learning_sessions_insert_own"
  on public.learning_sessions for insert
  with check (auth.uid() = user_id);

drop policy if exists "learning_sessions_update_own" on public.learning_sessions;
create policy "learning_sessions_update_own"
  on public.learning_sessions for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- conversation_history: owner read only; turns recorded by sync-progress / voice-turn
drop policy if exists "conversation_history_select_own" on public.conversation_history;
create policy "conversation_history_select_own"
  on public.conversation_history for select
  using (auth.uid() = user_id);
