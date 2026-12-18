import React, { useMemo, useState } from 'react';
import { useApp } from '../store.jsx';
import { Empty, Kpi } from '../ui/parts.jsx';
import { zoneLabel } from '../ui/forms.jsx';
import { groupRows } from '../logic/schedule.js';
import { addDays, fmt, localToday, mondayOf, parse } from '../logic/dates.js';
import { cpm } from '../logic/cpm.js';
import { earlyOf } from '../logic/early.js';
import { downloadXlsx, printReport } from '../logic/exportFile.js';

// Master schedule: every task in the imported master schedule, by zone (each zone or zone group, then Area-wide,
// not-placed and site / building-wide groups, so a shared task shows once), with the critical path calculated from
// the schedule's own logic links (src/logic/cpm.js). Dates are the forecast: imported dates plus pushes and
// extensions logged in the app, carried through the links.
// Contract Substantial Completion: the project's milestone date (projects.contract_completion, 021_contract_completion.sql).
// The date box on the screen only changes this view, to test another date.
const wd = (n) => `${n} working day${Math.abs(n) === 1 ? '' : 's'}`;
const floatTxt = (tf) => (tf < 0 ? `${-tf} d behind` : tf === 0 ? 'Critical (0 d)' : `${tf} d float`);

export default function Master() {
  const { data, derived, user, can, setAdjust } = useApp();
  const today = localToday();
  const DEFAULT_TARGET = data.project.contractCompletion || '';
  const [target, setTarget] = useState(DEFAULT_TARGET);
  const [show, setShow] = useState('all'); // all | near | crit
  const [trade, setTrade] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState({});
  const rows = derived.FC.rows;
  const C = useMemo(() => cpm(rows, data.calendar, 'forecast', target), [rows, data.calendar, target]);
  const C0 = useMemo(() => cpm(rows, data.calendar, 'forecast', ''), [rows, data.calendar]); // float to the forecast finish
  const Ci = useMemo(() => cpm(rows, data.calendar, 'imported', target), [rows, data.calendar, target]); // as imported, for the MS Project comparison
  if (!C) return <section className="screen"><Empty>No master schedule loaded. Load one on Schedule import.</Empty></section>;

  const tasks = rows.filter((a) => a.category !== 'summary');
  // Tasks logged Completed ahead of their planned finish (recorded only; dates don't move).
  const earlyFn = earlyOf(data, derived); const earlyBy = new Map();
  data.actuals.forEach((e) => { const x = e.activityUid != null && earlyFn(e); if (x && (!earlyBy.has(e.activityUid) || x.d > earlyBy.get(e.activityUid).d)) earlyBy.set(e.activityUid, { ...x, day: e.day }); });
  const r = (a) => C.res.get(a.uid);
  const near = (a) => r(a) && r(a).tf <= 5;
  const trades = [...new Set(tasks.flatMap((a) => (a.trade || '').split(', ').filter(Boolean)))].sort((a, b) => a.localeCompare(b));
  const pick = (a) => (show === 'all' || (show === 'crit' ? r(a)?.crit : near(a))) && (!trade || (a.trade || '').split(', ').includes(trade)) && (!q || a.name.toLowerCase().includes(q.toLowerCase()));
  const groups = groupRows(tasks.filter(pick), data.zones);
  const emptyZones = data.zones.filter((z) => !tasks.some((a) => (a.zones || []).includes(z.code))).map((z) => z.code);

  const lo = tasks.reduce((m, a) => (a.start < m ? a.start : m), '9999'), hi = tasks.reduce((m, a) => (a.finish > m ? a.finish : m), target || '0000');
  const t0 = parse(mondayOf(lo)).getTime(), span = Math.max(1, parse(addDays(hi, 7)).getTime() - t0);
  const pc = (d) => (100 * (parse(d).getTime() - t0)) / span;
  const months = []; for (let d = mondayOf(lo).slice(0, 7) + '-01'; d <= hi; d = addDays(d.slice(0, 7) + '-28', 7).slice(0, 7) + '-01') months.push(d);

  const crit = tasks.filter((a) => r(a)?.crit), nearOnly = tasks.filter((a) => r(a) && r(a).tf > 0 && r(a).tf <= 5);
  const behindTasks = tasks.filter((a) => r(a)?.tf < 0);
  const openEnds = tasks.filter((a) => C.res.get(a.uid)?.openEnd);
  const mspCrit = tasks.filter((a) => a.critical);
  const calcOnly = tasks.filter((a) => Ci.res.get(a.uid)?.crit && !a.critical), mspOnly = tasks.filter((a) => a.critical && !Ci.res.get(a.uid)?.crit);
  const where = (a) => ((a.zones || []).length ? a.zones.map(zoneLabel).join(', ') : a.area || a.bucket || (a.path || '').split(' › ').slice(-1)[0] || 'Site');
  const sc = C.end;

  const exportRep = () => ({
    title: `${data.project.code} ${data.project.name} · Master schedule and critical path`,
    subtitle: `Forecast dates (imported schedule plus pushes logged in the app) · contract date ${target ? fmt(target, 'shortY') : 'not set'} · exported ${fmt(today, 'shortY')}${user?.name && user.role !== 'Visitor' ? ' by ' + user.name : ''}`,
    file: `${data.project.code}_Master-schedule_${today}`,
    sheets: [
      { name: 'Summary', rows: [['Measure', 'Value'], ...kpis.map((k) => [k.l, k.v])], widths: [50, 30] },
      { name: 'Driving path', note: `Driving path into ${sc.name}: each task is the predecessor with the least slack into the next.`, rows: [['#', 'Task', 'Zone / group', 'Trade', 'Start', 'Finish', 'Link from previous', 'Total float'], ...C.path.map((p, i) => [i + 1, p.a.name, where(p.a), p.a.trade || '', fmt(p.a.start, 'shortY'), fmt(p.a.finish, 'shortY'), p.link, floatTxt(p.tf)])] },
      { name: 'All tasks', note: 'Total float in working days to the contract date (negative = behind it). Float to forecast finish = days a task can slip before it moves Substantial Completion.', rows: [['Zone / group', 'Task', 'Trade', 'Start', 'Finish', 'Imported start', 'Imported finish', 'Total float (contract)', 'Float to forecast finish', 'Critical (calculated)', 'Critical in MS Project', 'Predecessors', 'Successors', 'Late finish'],
        ...groupRows(tasks, data.zones).flatMap((g) => g.rows.flatMap((gr) => gr.items.sort((a, b) => a.start.localeCompare(b.start)).map((a) => { const x = r(a); return [gr.t, a.name, a.trade || '', fmt(a.start, 'shortY'), fmt(a.finish, 'shortY'), fmt(a.baseStart || a.start, 'shortY'), fmt(a.baseFinish || a.finish, 'shortY'), x?.tf ?? '', C0.res.get(a.uid)?.tf ?? '', x?.crit ? 'Yes' : '', a.critical ? 'Yes' : '', x?.preds ?? '', x?.succs ?? '', x ? fmt(x.lateFinish, 'shortY') : '']; })))] },
      { name: 'vs MS Project', note: 'Calculated on the imported dates to the same contract date, so it compares like with like.', rows: [['Difference', 'Task', 'Zone / group', 'Trade', 'Finish', 'Calculated float'], ...calcOnly.map((a) => ['Critical by logic, not flagged in MS Project', a.name, where(a), a.trade || '', fmt(a.finish, 'shortY'), Ci.res.get(a.uid).tf]), ...mspOnly.map((a) => ['Flagged in MS Project, not critical by logic', a.name, where(a), a.trade || '', fmt(a.finish, 'shortY'), Ci.res.get(a.uid)?.tf ?? ''])] },
      { name: 'Open ends', note: 'Tasks with no successor: their float is measured to the project finish and may be overstated.', rows: [['Task', 'Zone / group', 'Trade', 'Finish', 'Total float'], ...openEnds.map((a) => [a.name, where(a), a.trade || '', fmt(a.finish, 'shortY'), r(a).tf])] },
    ],
  });
  const kpis = [
    { v: fmt(sc.finish, 'shortY'), l: `${sc.name} (forecast)` },
    { v: target ? (C.behind > 0 ? `${C.behind} d late` : C.behind < 0 ? `${-C.behind} d early` : 'On date') : '—', l: target ? `vs contract date ${fmt(target, 'shortY')}` : 'No contract date set', tone: C.behind > 0 ? 'bad' : '' },
    { v: crit.length, l: target ? 'Critical tasks (float ≤ 0 to the contract date)' : 'Critical tasks (float 0)', tone: 'bad' },
    { v: C0.path.length, l: 'Tasks on the driving path' },
    { v: nearOnly.length, l: 'Near-critical (1–5 d float)' },
    { v: earlyBy.size, l: 'Completed ahead of schedule (logged)' },
    { v: openEnds.length, l: 'Open ends (no successor)', tone: openEnds.length ? 'bad' : '' },
    { v: `${mspCrit.length - mspOnly.length} of ${mspCrit.length}`, l: 'MS Project critical flags the logic confirms' },
  ];
  const tog = (k) => setOpen((o) => ({ ...o, [k]: !(o[k] ?? true) }));

  return (
    <section className="screen">
      <div className="card">
        <div className="card-h"><h2>Master schedule · all zones</h2>
          <div className="row"><button type="button" className="btn small" onClick={() => downloadXlsx(exportRep())}>Excel (.xlsx)</button><button type="button" className="btn small" onClick={() => printReport({ ...exportRep(), sheets: exportRep().sheets.filter((s) => s.name !== 'All tasks' && s.name !== 'Open ends') })}>Print / PDF</button></div></div>
        <p className="note">Every task in the master schedule, by zone. Critical path calculated from the schedule's own logic links ({tasks.reduce((s, a) => s + (a.preds || []).length, 0)} links) on the project calendar, using forecast dates (imported plus pushes logged in the app). Total float is measured to the contract date: 0 = critical, negative = that many working days behind it.
          {C.loops && <b className="bad"> Warning: the links loop back on themselves somewhere, so some float may be wrong.</b>}</p>
        <div className="row">
          <label className="inline">Contract Substantial Completion <input type="date" value={target} onChange={(e) => setTarget(e.target.value)} /></label>
          {target !== DEFAULT_TARGET && DEFAULT_TARGET && <button type="button" className="link" onClick={() => setTarget(DEFAULT_TARGET)}>Back to the milestone date ({fmt(DEFAULT_TARGET, 'shortY')})</button>}
          {target && <button type="button" className="link" onClick={() => setTarget('')}>Measure float to forecast finish instead</button>}
        </div>
      </div>
      <div className="kpis">{kpis.map((k) => <Kpi key={k.l} v={k.v} l={k.l} tone={k.tone} />)}</div>

      <div className="card">
        <h2>Driving path to {sc.name}</h2>
        <p className="note">The chain of tasks that sets the forecast finish: from {sc.name} back, each step is the predecessor with the least slack into the next. Delay any of these and the finish moves.</p>
        <div className="tbl-wrap"><table className="tbl"><thead><tr><th>#</th><th>Task</th><th>Zone / group</th><th>Trade</th><th>Start</th><th>Finish</th><th>Link</th><th>Float</th></tr></thead>
          <tbody>{C.path.map((p, i) => <tr key={p.a.uid} className={p.tf <= 0 ? 'od' : ''}><td>{i + 1}</td><td>{p.a.name}{p.a.shift > 0 && <small className="sub">Pushed +{p.a.shift} working days</small>}</td><td>{where(p.a)}</td><td>{p.a.trade}</td><td className="nowrap">{fmt(p.a.start, 'shortY')}</td><td className="nowrap">{fmt(p.a.finish, 'shortY')}</td><td>{p.link}</td><td className="nowrap">{floatTxt(p.tf)}</td></tr>)}</tbody></table></div>
      </div>

      <div className="card">
        <div className="card-h"><h2>All zones</h2>
          <div className="row">
            <div className="seg">{[['all', 'All tasks'], ['near', 'Critical + near-critical'], ['crit', 'Critical only']].map(([k, l]) => <button type="button" key={k} className={show === k ? 'on' : ''} onClick={() => setShow(k)}>{l}</button>)}</div>
            <label className="inline">Trade <select value={trade} onChange={(e) => setTrade(e.target.value)}><option value="">All trades</option>{trades.map((t) => <option key={t}>{t}</option>)}</select></label>
            <input type="search" placeholder="Find a task" value={q} onChange={(e) => setQ(e.target.value)} />
            <button type="button" className="link" onClick={() => setOpen(Object.fromEntries(groups.flatMap((g) => g.rows.map((x) => [x.key, false]))))}>Collapse all</button>
            <button type="button" className="link" onClick={() => setOpen({})}>Expand all</button>
          </div></div>
        <p className="note">Red outline = critical; orange = 1–5 working days of float; grey = complete in the schedule. Red dashed line = today{target ? ', black line = contract date' : ''}.{emptyZones.length ? ` Zones with no tasks in the schedule: ${emptyZones.join(', ')}.` : ''}</p>
        {groups.length ? (
          <div className="gantt master">
            <div className="gr hd"><div className="lb">Zone / task</div><div className="tk">{months.map((m) => <span key={m} className="mo" style={{ left: pc(m) + '%' }}>{fmt(m, 'my')}</span>)}</div></div>
            {groups.map((g) => (
              <React.Fragment key={g.title}>
                <div className="gr gp">{g.title === 'Takt zones' ? 'Zones' : g.title}</div>
                {g.rows.map((gr) => {
                  const isOpen = open[gr.key] ?? true; const items = gr.items.slice().sort((a, b) => a.start.localeCompare(b.start));
                  const s = items[0].start, f = items.reduce((m, a) => (a.finish > m ? a.finish : m), ''), nc = items.filter((a) => r(a)?.crit).length;
                  return (
                    <React.Fragment key={gr.key}>
                      <div className="gr zh click" onClick={() => tog(gr.key)}><div className="lb"><b>{isOpen ? '▾' : '▸'} {gr.t}</b> <small className="sub-i">{items.length} task{items.length === 1 ? '' : 's'}{nc ? ` · ${nc} critical` : ''}</small></div>
                        <div className="tk"><i className={nc ? 'crit' : ''} style={{ left: pc(s) + '%', width: Math.max(0.6, pc(addDays(f, 1)) - pc(s)) + '%', opacity: 0.45 }} /></div></div>
                      {isOpen && items.map((a) => { const x = r(a); return (
                        <div key={a.uid} className={'gr' + (can('plan') ? ' click' : '')} onClick={can('plan') ? () => setAdjust(derived.items.find((y) => y.uid === a.uid) || a) : undefined}
                          title={`${a.name}${a.trade ? ' · ' + a.trade : ''} · ${fmt(a.start)} – ${fmt(a.finish, 'shortY')} · ${x ? floatTxt(x.tf) : ''}${a.critical ? ' · critical in MS Project' : ''}${x?.openEnd ? ' · no successor' : ''}`}>
                          <div className="lb">{a.milestone ? '◆ ' : ''}{a.name}{earlyBy.has(a.uid) && <span className="early" title={`Completed ${fmt(earlyBy.get(a.uid).day, 'shortY')}, planned finish ${fmt(earlyBy.get(a.uid).planned, 'shortY')}`}>✓ {earlyBy.get(a.uid).d} d early</span>}<small className="sub-i"> {a.trade}{x ? ` · ${x.tf < 0 ? x.tf : x.tf} d` : ''}</small></div>
                          <div className="tk"><i className={(+a.pct >= 100 || derived.doneOn?.has(String(a.uid)) ? 'done ' : '') + (x?.crit ? 'crit ' : x && x.tf <= 5 ? 'near ' : '') + (a.milestone ? 'ms' : '')} style={{ left: pc(a.start) + '%', width: a.milestone ? undefined : Math.max(0.4, pc(addDays(a.finish, 1)) - pc(a.start)) + '%' }} />
                            <span className="ln td" style={{ left: pc(today) + '%' }} />{target && <span className="ln" style={{ left: pc(addDays(target, 1)) + '%' }} />}</div>
                        </div>); })}
                    </React.Fragment>);
                })}
              </React.Fragment>))}
          </div>) : <Empty>No tasks match.</Empty>}
      </div>

      <div className="card">
        <h2>Calculated vs MS Project</h2>
        <p className="note">Recalculated on the imported dates to the same contract date, so it compares like with like. MS Project flags {mspCrit.length} tasks critical; the logic confirms {mspCrit.length - mspOnly.length} of them{calcOnly.length ? ` and finds ${calcOnly.length} more` : ''}. Differences usually come from the calendar (non-working days in the app vs the MS Project calendar) or links MS Project treats differently.</p>
        {calcOnly.length + mspOnly.length ? (
          <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Difference</th><th>Task</th><th>Zone / group</th><th>Trade</th><th>Finish</th><th>Calculated float</th></tr></thead>
            <tbody>{[...calcOnly.map((a) => ['Critical by logic, not flagged', a]), ...mspOnly.map((a) => ['Flagged in MS Project, not critical by logic', a])].map(([k, a]) => <tr key={k + a.uid}><td>{k}</td><td>{a.name}</td><td>{where(a)}</td><td>{a.trade}</td><td className="nowrap">{fmt(a.finish, 'shortY')}</td><td>{Ci.res.get(a.uid)?.tf ?? ''}</td></tr>)}</tbody></table></div>
        ) : <Empty>No differences.</Empty>}
        {openEnds.length > 0 && <details className="bucket"><summary>{openEnds.length} open end{openEnds.length === 1 ? '' : 's'}: tasks with no successor (their float may be overstated)</summary>
          <ul className="plain">{openEnds.map((a) => <li key={a.uid}>{a.name} <small className="sub-i">{where(a)} · {a.trade} · finishes {fmt(a.finish, 'shortY')} · {wd(r(a).tf)}</small></li>)}</ul></details>}
        {behindTasks.length > 0 && <p className="note">{behindTasks.length} tasks are behind the contract date (negative float).</p>}
      </div>
    </section>
  );
}
