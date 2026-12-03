-- F3 (需求 6a): announcements shown on /dashboard/announcement, the landing
-- page for everyone. Plain text only (links are auto-detected when rendered).
create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  body text not null default '' check (char_length(body) <= 10000),
  is_pinned boolean not null default false,
  is_published boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_announcements_listing
  on public.announcements (is_published, is_pinned desc, created_at desc);

create or replace function public.update_announcements_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists announcements_updated_at on public.announcements;
create trigger announcements_updated_at
  before update on public.announcements
  for each row execute function public.update_announcements_updated_at();

alter table public.announcements enable row level security;

drop policy if exists "Published announcements are viewable by everyone" on public.announcements;
create policy "Published announcements are viewable by everyone"
  on public.announcements for select
  to anon, authenticated
  using (is_published or private.is_admin());

drop policy if exists "Admins manage announcements" on public.announcements;
create policy "Admins manage announcements"
  on public.announcements for all
  to authenticated
  using (private.is_admin())
  with check (private.is_admin());

grant select on public.announcements to anon, authenticated;
grant insert, update, delete on public.announcements to authenticated;
grant all on public.announcements to service_role;
