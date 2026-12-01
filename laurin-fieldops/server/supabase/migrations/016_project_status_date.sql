-- Schedule import sets the project's status date (replace_activities, 002_security.sql).
-- replace_activities runs with the caller's rights, and projects had no update policy, so the
-- status date silently stayed at its old value after every import. Owners (the only role that
-- can import a schedule) can now update their own project row.
-- Run in Supabase › SQL editor. Safe to run again.
drop policy if exists owner_update_projects on projects;
create policy owner_update_projects on projects for update
  using (my_role(code) = 'Owner')
  with check (my_role(code) = 'Owner');
