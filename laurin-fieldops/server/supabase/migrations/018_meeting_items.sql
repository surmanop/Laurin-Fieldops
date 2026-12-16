-- Weekly trade meeting items that are not in the schedule: safety items, deliveries, inspections, roadblocks and the
-- parking lot. Entered on the Trade meeting screen and printed in the meeting agenda (Word). Owners and Supers write;
-- everyone on the project reads (WCHS is also readable without signing in, like the other tables).
-- Run in Supabase › SQL editor. Safe to run again.
create table if not exists meeting_items (
  id uuid primary key default gen_random_uuid(),
  project text references projects(code) on delete cascade,
  kind text not null check (kind in ('safety', 'delivery', 'inspection', 'roadblock', 'parking')),
  day date,
  zone text not null default '',
  what text not null,
  owner text not null default '',
  note text not null default '',
  status text not null default 'Open' check (status in ('Open', 'Closed')),
  closed_on date,
  by uuid references auth.users(id) default auth.uid(),
  at timestamptz not null default now()
);
create index if not exists meeting_items_project on meeting_items (project, kind, status);
alter table meeting_items enable row level security;
drop policy if exists read_meeting_items on meeting_items;
create policy read_meeting_items on meeting_items for select using (my_role(project) is not null);
drop policy if exists public_read_meeting_items on meeting_items;
create policy public_read_meeting_items on meeting_items for select to anon, authenticated using (project = 'WCHS');
drop policy if exists field_write_meeting_items on meeting_items;
create policy field_write_meeting_items on meeting_items for all using (my_role(project) in ('Owner', 'Super')) with check (my_role(project) in ('Owner', 'Super'));
do $$ begin
  alter publication supabase_realtime add table meeting_items;
exception when duplicate_object then null; end $$;
