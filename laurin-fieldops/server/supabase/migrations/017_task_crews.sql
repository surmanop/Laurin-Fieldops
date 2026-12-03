-- Planned crew size per schedule task (resource requirement), keyed by MS Project unique ID so it carries over
-- schedule updates. First filled from the WCHS Miro pull plan board (Dec 3, 2026); Owners and Supers can edit it
-- on the Trade screen. Drives the "Crew per day" view of the Trade screen's forecast chart.
-- Run in Supabase › SQL editor. Safe to run again.
create table if not exists task_crews (
  project text references projects(code) on delete cascade,
  schedule_uid int not null,
  crew int not null check (crew between 0 and 200),
  source text not null default '',
  note text not null default '',
  by uuid references auth.users(id) default auth.uid(),
  at timestamptz not null default now(),
  primary key (project, schedule_uid)
);
alter table task_crews enable row level security;
drop policy if exists read_task_crews on task_crews;
create policy read_task_crews on task_crews for select using (my_role(project) is not null);
drop policy if exists public_read_task_crews on task_crews;
create policy public_read_task_crews on task_crews for select to anon, authenticated using (project = 'WCHS');
drop policy if exists field_write_task_crews on task_crews;
create policy field_write_task_crews on task_crews for all using (my_role(project) in ('Owner', 'Super')) with check (my_role(project) in ('Owner', 'Super'));
do $$ begin
  alter publication supabase_realtime add table task_crews;
exception when duplicate_object then null; end $$;
