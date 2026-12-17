-- Supers get every Owner right except people and roles (Dec 2026).
-- Adds Super write policies alongside the existing Owner ones; Owner policies are untouched.
-- Stays Owner-only: memberships (roles, foreman trades), invites / invite_member (adding people), and
-- api/set-temp-password.js (temporary passwords).
do $$
declare t text;
begin
  foreach t in array array['zones','rooms','area_zones','zone_rules','calendar_exceptions','schedule_versions','activities','takt_settings','wagons','wagon_tasks','schedule_adjustments'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists super_write_%1$s on %1$I', t);
      execute format('create policy super_write_%1$s on %1$I for all using (my_role(project) = ''Super'') with check (my_role(project) = ''Super'')', t);
    end if;
  end loop;
end $$;

-- Master trade list (no project column; same test as write_trades in 002_security.sql)
drop policy if exists super_write_trades on trades;
create policy super_write_trades on trades for all
  using (exists (select 1 from memberships where user_id = auth.uid() and role = 'Super'))
  with check (exists (select 1 from memberships where user_id = auth.uid() and role = 'Super'));

-- Project status date (set by schedule import)
drop policy if exists super_update_projects on projects;
create policy super_update_projects on projects for update
  using (my_role(code) = 'Super')
  with check (my_role(code) = 'Super');
