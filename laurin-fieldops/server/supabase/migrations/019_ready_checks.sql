-- Make-ready checks ticked at the Wednesday trade meeting: labour, materials, equipment, tools and permissions per
-- task starting in the next 2 weeks. target = the schedule task's UID, or the takt cell key ('tk:wagon|zone').
-- Owners and Supers tick them; everyone on the project reads them (WCHS is also readable without signing in).
-- Run in Supabase › SQL editor. Safe to run again.
create table if not exists ready_checks (
  project text references projects(code) on delete cascade,
  target text not null,
  item text not null check (item in ('labour', 'materials', 'equipment', 'tools', 'permissions')),
  ok boolean not null default true,
  by uuid references auth.users(id) default auth.uid(),
  at timestamptz not null default now(),
  primary key (project, target, item)
);
alter table ready_checks enable row level security;
drop policy if exists read_ready_checks on ready_checks;
create policy read_ready_checks on ready_checks for select using (my_role(project) is not null);
drop policy if exists public_read_ready_checks on ready_checks;
create policy public_read_ready_checks on ready_checks for select to anon, authenticated using (project = 'WCHS');
drop policy if exists field_write_ready_checks on ready_checks;
create policy field_write_ready_checks on ready_checks for all using (my_role(project) in ('Owner', 'Super')) with check (my_role(project) in ('Owner', 'Super'));
do $$ begin
  alter publication supabase_realtime add table ready_checks;
exception when duplicate_object then null; end $$;
