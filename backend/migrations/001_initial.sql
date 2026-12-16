-- Site Visit Copilot: initial schema. Run in the Supabase SQL editor or via the CLI.
-- Backend uses the service-role key (bypasses RLS). RLS is enabled with no policies,
-- so anon/authenticated roles have no access.

create extension if not exists pgcrypto;

create table if not exists homes (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  created_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
);

create table if not exists assets (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references homes(id) on delete cascade,
  kind text not null check (kind in ('image', 'audio', 'text')),
  storage_path text not null,
  mime_type text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists assets_home_id_idx on assets(home_id);

create table if not exists pipeline_runs (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references homes(id) on delete cascade,
  schema_version text not null,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'completed', 'partial', 'failed')),
  stage text,
  observations jsonb not null default '[]'::jsonb,
  errors jsonb not null default '[]'::jsonb,
  metrics jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists pipeline_runs_home_id_idx on pipeline_runs(home_id, created_at desc);
-- At most one active run per home (prevents duplicate processing).
create unique index if not exists pipeline_runs_one_active_per_home
  on pipeline_runs(home_id) where status in ('queued', 'running');

create table if not exists surveys (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null unique references pipeline_runs(id) on delete cascade,
  home_id uuid not null references homes(id) on delete cascade,
  schema_version text not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists surveys_home_id_idx on surveys(home_id, created_at desc);

create table if not exists evaluations (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references pipeline_runs(id) on delete cascade,
  metrics jsonb not null default '{}'::jsonb,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table homes enable row level security;
alter table assets enable row level security;
alter table pipeline_runs enable row level security;
alter table surveys enable row level security;
alter table evaluations enable row level security;

-- Private storage bucket (no public access, no storage policies).
insert into storage.buckets (id, name, public)
values ('site-visits', 'site-visits', false)
on conflict (id) do update set public = false;
