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

-- =============================================================
--  Migration: sharing documents with other people.
--  Run separately against a database that already has library_items.
--
--  * item_shares: who an item is shared with (by email) and whether they
--    can view or edit it. Only the item's owner can add, change or remove
--    shares; people can see the shares made to their own email.
--  * library_items.linked_ids: the items a document links to or shows
--    (maps, dungeons, creatures …). People a document is shared with can
--    view those too (not edit them), so links and map pictures work.
--    Only items belonging to the document's owner, or to someone who can
--    edit the document, are opened up this way.
--  * Editors can change an item's name and contents, never its owner;
--    only the owner can delete it.
--  * updated_by_email records who saved last, for "someone else saved"
--    warnings.
--
--  Access is matched on the email people log in with, so keep "Confirm
--  email" switched on (Authentication → Sign In / Providers → Email):
--  otherwise anyone could sign up with someone else's address.
-- =============================================================
alter table public.library_items add column if not exists linked_ids text[] not null default '{}';
alter table public.library_items add column if not exists updated_by_email text;

create table if not exists public.item_shares (
  item_id    uuid not null references public.library_items(id) on delete cascade,
  email      text not null check (email = lower(email) and position('@' in email) > 1),
  role       text not null default 'view' check (role in ('view','edit')),
  shared_by  text default lower(auth.jwt() ->> 'email'),
  created_at timestamptz not null default now(),
  primary key (item_id, email)
);
create index if not exists item_shares_email_idx on public.item_shares (email);
create index if not exists library_items_linked_ids_idx on public.library_items using gin (linked_ids);

alter table public.item_shares enable row level security;

create or replace function public.my_email() returns text
language sql stable as $$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;

create or replace function public.owns_item(item uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from library_items where id = item and user_id = auth.uid());
$$;

create or replace function public.can_edit_item(item uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from library_items where id = item and user_id = auth.uid())
      or exists (select 1 from item_shares where item_id = item and email = public.my_email() and role = 'edit');
$$;

create or replace function public.can_read_item(item uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from library_items i where i.id = item and (
      i.user_id = auth.uid()
      or exists (select 1 from item_shares s where s.item_id = i.id and s.email = public.my_email())
      or exists (
        select 1 from library_items d
        join item_shares s on s.item_id = d.id and s.email = public.my_email()
        where d.linked_ids @> array[i.id::text]
          and (i.user_id = d.user_id
               or exists (select 1 from item_shares e join auth.users u on lower(u.email) = e.email
                          where e.item_id = d.id and e.role = 'edit' and u.id = i.user_id))
      )
    )
  );
$$;

revoke all on function public.owns_item(uuid), public.can_edit_item(uuid), public.can_read_item(uuid) from public;
grant execute on function public.owns_item(uuid), public.can_edit_item(uuid), public.can_read_item(uuid) to authenticated;

drop policy if exists "select own items" on public.library_items;
drop policy if exists "update own items" on public.library_items;
drop policy if exists "select own or shared items" on public.library_items;
drop policy if exists "update own or shared items" on public.library_items;
create policy "select own or shared items" on public.library_items
  for select using (auth.uid() = user_id or public.can_read_item(id));
create policy "update own or shared items" on public.library_items
  for update using (auth.uid() = user_id or public.can_edit_item(id))
  with check (auth.uid() = user_id or public.can_edit_item(id));

-- Editors can't take an item over: the owner never changes on update
create or replace function public.library_items_keep_owner() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' then new.user_id := old.user_id; end if;
  new.updated_by_email := public.my_email();
  return new;
end;
$$;
drop trigger if exists library_items_keep_owner on public.library_items;
create trigger library_items_keep_owner
before insert or update on public.library_items
for each row execute function public.library_items_keep_owner();

drop policy if exists "owner or recipient reads shares" on public.item_shares;
drop policy if exists "owner adds shares" on public.item_shares;
drop policy if exists "owner changes shares" on public.item_shares;
drop policy if exists "owner removes shares" on public.item_shares;
create policy "owner or recipient reads shares" on public.item_shares
  for select using (public.owns_item(item_id) or email = public.my_email());
create policy "owner adds shares" on public.item_shares
  for insert with check (public.owns_item(item_id));
create policy "owner changes shares" on public.item_shares
  for update using (public.owns_item(item_id)) with check (public.owns_item(item_id));
create policy "owner removes shares" on public.item_shares
  for delete using (public.owns_item(item_id));

-- =============================================================
--  Migration: public links ("anyone with the link can view").
--  Run after the sharing migration.
--
--  * library_items.is_public: the owner can let anyone with the link read
--    an item without logging in. Only the owner can switch it on or off.
--  * get_public_item(id): the item and the owner's items it links to
--    (maps, dungeons, creatures …), for the public reading page. Public
--    items are only reachable by id: they can't be listed or searched.
-- =============================================================
alter table public.library_items add column if not exists is_public boolean not null default false;

create or replace function public.library_items_keep_owner() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    new.user_id := old.user_id;
    if old.user_id is distinct from auth.uid() then new.is_public := old.is_public; end if;
  end if;
  new.updated_by_email := public.my_email();
  return new;
end;
$$;

create or replace function public.get_public_item(item uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'item', to_jsonb(d) - 'user_id' - 'updated_by_email',
    'linked', coalesce((
      select jsonb_agg(to_jsonb(i) - 'user_id' - 'updated_by_email')
      from library_items i
      where i.id::text = any(d.linked_ids) and i.user_id = d.user_id and i.id <> d.id
    ), '[]'::jsonb))
  from library_items d
  where d.id = item and d.is_public;
$$;

revoke all on function public.get_public_item(uuid) from public;
grant execute on function public.get_public_item(uuid) to anon, authenticated;
