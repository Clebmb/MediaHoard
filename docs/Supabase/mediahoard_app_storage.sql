create table if not exists public.mediahoard_app_storage (
  user_id uuid not null references auth.users(id) on delete cascade,
  key text not null,
  value text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

alter table public.mediahoard_app_storage enable row level security;

drop policy if exists "MediaHoard users can read their own storage" on public.mediahoard_app_storage;
create policy "MediaHoard users can read their own storage"
on public.mediahoard_app_storage
for select
using (auth.uid() = user_id);

drop policy if exists "MediaHoard users can insert their own storage" on public.mediahoard_app_storage;
create policy "MediaHoard users can insert their own storage"
on public.mediahoard_app_storage
for insert
with check (auth.uid() = user_id);

drop policy if exists "MediaHoard users can update their own storage" on public.mediahoard_app_storage;
create policy "MediaHoard users can update their own storage"
on public.mediahoard_app_storage
for update
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "MediaHoard users can delete their own storage" on public.mediahoard_app_storage;
create policy "MediaHoard users can delete their own storage"
on public.mediahoard_app_storage
for delete
using (auth.uid() = user_id);
