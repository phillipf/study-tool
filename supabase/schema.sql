create extension if not exists pgcrypto;

create table if not exists public.exams (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) > 0),
  exam_date date not null,
  created_at timestamptz not null default now()
);

create table if not exists public.topics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  exam_id uuid not null references public.exams(id) on delete cascade,
  name text not null check (char_length(trim(name)) > 0),
  created_at timestamptz not null default now()
);

create table if not exists public.study_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  topic_id uuid not null references public.topics(id) on delete cascade,
  session_date date not null,
  result integer not null check (result >= 0 and result <= 100),
  confidence integer not null check (confidence >= 1 and confidence <= 5),
  created_at timestamptz not null default now()
);

create index if not exists exams_user_id_exam_date_idx
  on public.exams (user_id, exam_date);

create index if not exists topics_user_id_exam_id_idx
  on public.topics (user_id, exam_id);

create index if not exists study_sessions_user_id_topic_id_date_idx
  on public.study_sessions (user_id, topic_id, session_date);

alter table public.exams enable row level security;
alter table public.topics enable row level security;
alter table public.study_sessions enable row level security;

drop policy if exists exams_select_own on public.exams;
drop policy if exists exams_insert_own on public.exams;
drop policy if exists exams_update_own on public.exams;
drop policy if exists exams_delete_own on public.exams;

drop policy if exists topics_select_own on public.topics;
drop policy if exists topics_insert_own on public.topics;
drop policy if exists topics_update_own on public.topics;
drop policy if exists topics_delete_own on public.topics;

drop policy if exists sessions_select_own on public.study_sessions;
drop policy if exists sessions_insert_own on public.study_sessions;
drop policy if exists sessions_update_own on public.study_sessions;
drop policy if exists sessions_delete_own on public.study_sessions;

create policy exams_select_own on public.exams
  for select using (auth.uid() = user_id);

create policy exams_insert_own on public.exams
  for insert with check (auth.uid() = user_id);

create policy exams_update_own on public.exams
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy exams_delete_own on public.exams
  for delete using (auth.uid() = user_id);

create policy topics_select_own on public.topics
  for select using (auth.uid() = user_id);

create policy topics_insert_own on public.topics
  for insert with check (auth.uid() = user_id);

create policy topics_update_own on public.topics
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy topics_delete_own on public.topics
  for delete using (auth.uid() = user_id);

create policy sessions_select_own on public.study_sessions
  for select using (auth.uid() = user_id);

create policy sessions_insert_own on public.study_sessions
  for insert with check (auth.uid() = user_id);

create policy sessions_update_own on public.study_sessions
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy sessions_delete_own on public.study_sessions
  for delete using (auth.uid() = user_id);
