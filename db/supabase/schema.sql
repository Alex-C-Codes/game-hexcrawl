-- =============================================================
--  Content library table (hexmaps, battlemaps, 3D battlemaps,
--  articles, settlement maps) — run once in the Supabase SQL editor.
-- =============================================================

create table if not exists public.library_items (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  type       text not null check (type in ('hexmap','battlemap','voxel3d','article','settlement','faction','item','creature','spell')),
  name       text not null default 'Untitled',
  data       jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.library_items enable row level security;

create policy "select own items" on public.library_items
  for select using (auth.uid() = user_id);

create policy "insert own items" on public.library_items
  for insert with check (auth.uid() = user_id);

create policy "update own items" on public.library_items
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "delete own items" on public.library_items
  for delete using (auth.uid() = user_id);

create or replace function public.set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists library_items_set_updated_at on public.library_items;
create trigger library_items_set_updated_at
before update on public.library_items
for each row execute function public.set_updated_at();

-- =============================================================
--  Migration: add 'faction' as a library item type.
--  CREATE TABLE IF NOT EXISTS above is a no-op on an existing table, so run
--  this separately against a database that already has library_items.
-- =============================================================
alter table public.library_items drop constraint if exists library_items_type_check;
alter table public.library_items add constraint library_items_type_check
  check (type in ('hexmap','battlemap','voxel3d','article','settlement','faction'));

-- =============================================================
--  Migration: add 'item' and 'creature' as library item types
--  (placed as tokens on squares in the dungeon battlemap editor).
--  Run separately against a database that already has library_items.
-- =============================================================
alter table public.library_items drop constraint if exists library_items_type_check;
alter table public.library_items add constraint library_items_type_check
  check (type in ('hexmap','battlemap','voxel3d','article','settlement','faction','item','creature'));

-- =============================================================
--  Migration: add 'spell' as a library item type (custom spells).
--  Run separately against a database that already has library_items.
--  Includes 'item' and 'creature', so it also covers the previous migration.
-- =============================================================
alter table public.library_items drop constraint if exists library_items_type_check;
alter table public.library_items add constraint library_items_type_check
  check (type in ('hexmap','battlemap','voxel3d','article','settlement','faction','item','creature','spell'));

-- =============================================================
--  Migration: adventures and publishing.
--  Run separately against a database that already has library_items.
--
--  * 'adventure' (and 'fragment', used later for map fragments) become
--    library item types.
--  * published_adventures holds the frozen copy made when an adventure is
--    published. Only its owner can read or change the row directly; that
--    includes dm_data (the complete copy, secrets and all).
--  * Anyone with the link reads the published adventure through
--    get_published_adventure(), which returns only the public columns:
--    public_view is already filtered for the chosen visibility (secret doors
--    turned to wall, DM notes/tokens removed, unexplored hexes left out).
-- =============================================================
alter table public.library_items drop constraint if exists library_items_type_check;
alter table public.library_items add constraint library_items_type_check
  check (type in ('hexmap','battlemap','voxel3d','article','settlement','faction','item','creature','spell','adventure','fragment'));

create table if not exists public.published_adventures (
  id           uuid primary key,              -- same id as the adventure's library item
  owner_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name         text not null default 'Untitled Adventure',
  description  text not null default '',
  visibility   text not null default 'explored' check (visibility in ('full','explored','hidden')),
  public_view  jsonb not null default '{}'::jsonb,
  dm_data      jsonb not null default '{}'::jsonb,
  explored     jsonb not null default '{}'::jsonb,
  version      int  not null default 1,
  published_at timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.published_adventures enable row level security;

drop policy if exists "select own published" on public.published_adventures;
drop policy if exists "insert own published" on public.published_adventures;
drop policy if exists "update own published" on public.published_adventures;
drop policy if exists "delete own published" on public.published_adventures;
create policy "select own published" on public.published_adventures
  for select using (auth.uid() = owner_id);
create policy "insert own published" on public.published_adventures
  for insert with check (auth.uid() = owner_id);
create policy "update own published" on public.published_adventures
  for update using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy "delete own published" on public.published_adventures
  for delete using (auth.uid() = owner_id);

drop trigger if exists published_adventures_set_updated_at on public.published_adventures;
create trigger published_adventures_set_updated_at
before update on public.published_adventures
for each row execute function public.set_updated_at();

-- Link access: one adventure by id, public columns only. No listing.
create or replace function public.get_published_adventure(adventure_id uuid)
returns table (id uuid, name text, description text, visibility text,
               public_view jsonb, version int, published_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id, p.name, p.description, p.visibility,
         case when p.visibility = 'hidden' then '{}'::jsonb else p.public_view end,
         p.version, p.published_at
  from public.published_adventures p
  where p.id = adventure_id;
$$;

revoke all on function public.get_published_adventure(uuid) from public;
grant execute on function public.get_published_adventure(uuid) to anon, authenticated;

-- =============================================================
--  Migration: hosted play sessions (stage B).
--  A session is one running game of a published adventure: where the party
--  is, what's been revealed, the in-game clock. Only the DM who owns it can
--  read or change it.
-- =============================================================
create table if not exists public.play_sessions (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  adventure_id uuid not null references public.published_adventures(id) on delete cascade,
  name         text not null default 'Session',
  state        jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.play_sessions enable row level security;

drop policy if exists "select own sessions" on public.play_sessions;
drop policy if exists "insert own sessions" on public.play_sessions;
drop policy if exists "update own sessions" on public.play_sessions;
drop policy if exists "delete own sessions" on public.play_sessions;
create policy "select own sessions" on public.play_sessions
  for select using (auth.uid() = owner_id);
create policy "insert own sessions" on public.play_sessions
  for insert with check (auth.uid() = owner_id);
create policy "update own sessions" on public.play_sessions
  for update using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy "delete own sessions" on public.play_sessions
  for delete using (auth.uid() = owner_id);

drop trigger if exists play_sessions_set_updated_at on public.play_sessions;
create trigger play_sessions_set_updated_at
before update on public.play_sessions
for each row execute function public.set_updated_at();

-- =============================================================
--  Migration: random encounter tables as a library item type.
--  Includes every earlier type, so it also covers the previous
--  type migrations.
-- =============================================================
alter table public.library_items drop constraint if exists library_items_type_check;
alter table public.library_items add constraint library_items_type_check
  check (type in ('hexmap','battlemap','voxel3d','article','settlement','faction','item','creature','spell','adventure','fragment','encounter_table'));

-- =============================================================
--  Migration: documents (campaign books, dungeon keys, lore) and
--  locations (settlements and other places, used in a later stage).
--  Includes every earlier type.
-- =============================================================
alter table public.library_items drop constraint if exists library_items_type_check;
alter table public.library_items add constraint library_items_type_check
  check (type in ('hexmap','battlemap','voxel3d','article','settlement','faction','item','creature','spell','adventure','fragment','encounter_table','document','location'));
