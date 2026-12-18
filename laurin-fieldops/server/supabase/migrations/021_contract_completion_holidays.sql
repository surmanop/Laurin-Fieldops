-- Contract Substantial Completion milestone date, and the Alberta general holidays in the project calendar (Dec 2026).
-- Substantial Completion is measured against this date on the Master schedule and the Weekly report.
alter table projects add column if not exists contract_completion date;
update projects set contract_completion = '2027-06-30' where code = 'WCHS';

-- Alberta's 9 general holidays (Employment Standards Code) from Jul 2026 through 2027, weekdays only
-- (Dec 25 2026 and Jan 1 2027 already fall in the Christmas 2026 shutdown; Dec 25 2027 is a Saturday).
insert into calendar_exceptions (project, name, from_date, to_date)
select 'WCHS', h.name, h.d, h.d from (values
  ('Canada Day 2026', date '2026-07-01'),
  ('Labour Day 2026', date '2026-09-07'),
  ('Thanksgiving Day 2026', date '2026-10-12'),
  ('Remembrance Day 2026', date '2026-11-11'),
  ('Alberta Family Day 2027', date '2027-02-15'),
  ('Good Friday 2027', date '2027-03-26'),
  ('Victoria Day 2027', date '2027-05-24'),
  ('Canada Day 2027', date '2027-07-01'),
  ('Labour Day 2027', date '2027-09-06'),
  ('Thanksgiving Day 2027', date '2027-10-11'),
  ('Remembrance Day 2027', date '2027-11-11')
) h(name, d)
where not exists (select 1 from calendar_exceptions c where c.project = 'WCHS' and c.from_date = h.d and c.to_date = h.d);

select (select contract_completion::text from projects where code = 'WCHS') contract, (select count(*) from calendar_exceptions where project = 'WCHS') calendar_rows;
