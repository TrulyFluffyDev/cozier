-- Cozier <-> SLEEPR: game saves for games made in Cozier.
-- Run once in your Supabase project (SQL editor). Safe to run again.
-- Each signed-in SLEEPR user can only read and change their own saves.

create table if not exists public.cozier_saves (
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  game       text not null check (char_length(game) between 1 and 80),
  key        text not null check (char_length(key) between 1 and 120),
  value      jsonb not null check (pg_column_size(value) <= 65536),
  updated_at timestamptz not null default now(),
  primary key (user_id, game, key)
);

alter table public.cozier_saves enable row level security;

drop policy if exists "cozier saves: read own" on public.cozier_saves;
create policy "cozier saves: read own" on public.cozier_saves
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "cozier saves: add own" on public.cozier_saves;
create policy "cozier saves: add own" on public.cozier_saves
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists "cozier saves: change own" on public.cozier_saves;
create policy "cozier saves: change own" on public.cozier_saves
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "cozier saves: delete own" on public.cozier_saves;
create policy "cozier saves: delete own" on public.cozier_saves
  for delete to authenticated using (user_id = auth.uid());

grant select, insert, update, delete on public.cozier_saves to authenticated;

-- A player can keep at most 500 saves per game
create or replace function public.cozier_saves_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.cozier_saves where user_id = new.user_id and game = new.game and key <> new.key) >= 500 then
    raise exception 'Too many saves for this game';
  end if;
  return new;
end $$;

drop trigger if exists cozier_saves_limit on public.cozier_saves;
create trigger cozier_saves_limit before insert on public.cozier_saves
  for each row execute function public.cozier_saves_limit();
