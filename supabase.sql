-- Run in Supabase: SQL Editor > New query > paste > Run.
-- Safe to run again after an update: it never removes your hooks or settings.

create table if not exists public.hooks (
  id uuid primary key,
  slug text not null unique,
  data jsonb not null,
  views bigint not null default 0,
  link_pasted bigint not null default 0,
  unlocked bigint not null default 0,
  created_at timestamptz not null default now()
);

-- One row: cookie-signing secret, admin password, and which hook is the home page.
create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  secret text not null,
  password text not null,
  home uuid references public.hooks(id) on delete set null
);

-- Row level security with no policies: only the server's secret key can read or write.
alter table public.hooks enable row level security;
alter table public.settings enable row level security;
revoke all on public.hooks, public.settings from anon, authenticated;
grant select, insert, update, delete on public.hooks, public.settings to service_role;

-- Adds to the counters in one step, so simultaneous visits are never lost.
create or replace function public.add_hook_counts(hook uuid, v int, l int, u int)
returns void language sql set search_path = '' as $$
  update public.hooks
  set views = views + v, link_pasted = link_pasted + l, unlocked = unlocked + u
  where id = hook;
$$;
revoke execute on function public.add_hook_counts(uuid, int, int, int) from public, anon, authenticated;
grant execute on function public.add_hook_counts(uuid, int, int, int) to service_role;

-- Recent admin login attempts, shared by every copy of the app.
create table if not exists public.login_attempts (
  id bigint generated always as identity primary key,
  at timestamptz not null default now()
);
alter table public.login_attempts enable row level security;
revoke all on public.login_attempts from anon, authenticated;
grant select, insert, delete on public.login_attempts to service_role;

-- Records an attempt and returns true, or returns false once the limit is reached.
-- The lock makes simultaneous attempts wait their turn, so none is missed.
create or replace function public.allow_login_attempt(max_attempts int, window_seconds int)
returns boolean language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('login_attempts'));
  delete from public.login_attempts where at < now() - make_interval(secs => window_seconds);
  if (select count(*) from public.login_attempts) >= max_attempts then
    return false;
  end if;
  insert into public.login_attempts default values;
  return true;
end;
$$;
revoke execute on function public.allow_login_attempt(int, int) from public, anon, authenticated;
grant execute on function public.allow_login_attempt(int, int) to service_role;

create or replace function public.clear_login_attempts()
returns void language sql set search_path = '' as $$
  delete from public.login_attempts where true;
$$;
revoke execute on function public.clear_login_attempts() from public, anon, authenticated;
grant execute on function public.clear_login_attempts() to service_role;

-- Public bucket for landing page pictures (4 MB limit).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('covers', 'covers', true, 4194304, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;
