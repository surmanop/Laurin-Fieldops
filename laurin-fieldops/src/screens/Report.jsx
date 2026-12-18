import React, { useMemo, useState } from 'react';
import { useApp } from '../store.jsx';
import { DateBar } from '../ui/common.jsx';
import { Empty, Kpi } from '../ui/parts.jsx';
import { zoneLabel } from '../ui/forms.jsx';
import { ppc } from '../logic/schedule.js';
import { addDays, fmt, iso, isWorking, localToday } from '../logic/dates.js';
import { keyMilestones, makeWorkdays } from '../logic/forecast.js';
import { downloadXlsx, printReport } from '../logic/exportFile.js';
import { downloadDocx } from '../logic/docx.js';
import { context, missingLogs, missingSummary, pvaForWeek, pvaRow, PVA_HEADS, reliability, relRow, REL_HEADS } from '../logic/accountability.js';
import { earlyOf, earlyTxt } from '../logic/early.js';
import { buildTradeReport, tradeDocx, tradeList } from '../logic/tradeReport.js';

// Weekly report: manpower, progress, delays, PPC and next week, built only from what is logged in the app.
// Every table on screen is also a sheet in the Excel file and a section of the printout.
const STAT = ['Worked as planned', 'Partial / behind', 'Not worked', 'Completed', 'Unscheduled work'];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const localDay = (ts) => { if (!ts) return ''; const d = new Date(ts); return isNaN(d) ? '' : iso(new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))); };
const inRange = (d, a, b) => !!d && d >= a && d <= b;
const pctTxt = (p) => (p.pct == null ? '—' : `${p.pct}% (${p.done} of ${p.total})`);
const tally = (list, key) => [...list.reduce((m, x) => { const k = key(x) || 'Not given'; return m.set(k, [...(m.get(k) || []), x]); }, new Map())].sort((a, b) => a[0].localeCompare(b[0]));

export function buildWeekly(data, derived, week, today, opts = {}) {
  const zoneMode = opts.zoneMode === 'trade' ? 'trade' : 'zone';
  const end = addDays(week, 6), nextMon = addDays(week, 7), nextEnd = addDays(week, 13), prevMon = addDays(week, -7);
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));

  // 1. Manpower (site headcount per trade per day)
  const mp = data.manpower || [];
  const mpW = mp.filter((m) => inRange(m.day, week, end)), mpP = mp.filter((m) => inRange(m.day, prevMon, addDays(week, -1)));
  const cols = days.filter((d, i) => i < 5 || mpW.some((m) => m.day === d));
  const trades = [...new Set([...mpW, ...mpP].map((m) => m.trade))].sort((a, b) => (data.trades.indexOf(a) + 1 || 999) - (data.trades.indexOf(b) + 1 || 999) || a.localeCompare(b));
  const sum = (list) => list.reduce((s, m) => s + (+m.headcount || 0), 0);
  const daysOn = (list) => new Set(list.map((m) => m.day)).size;
  const manRows = trades.map((t) => {
    const w = mpW.filter((m) => m.trade === t), p = mpP.filter((m) => m.trade === t), tw = sum(w), tp = sum(p);
    return [t, ...cols.map((d) => { const v = w.filter((m) => m.day === d); return v.length ? sum(v) : ''; }), tw, daysOn(w) ? Math.round((10 * tw) / daysOn(w)) / 10 : '', tp, tw - tp];
  });
  const totW = sum(mpW), totP = sum(mpP);
  if (manRows.length) manRows.push(['All trades', ...cols.map((d) => { const v = mpW.filter((m) => m.day === d); return v.length ? sum(v) : ''; }), totW, daysOn(mpW) ? Math.round((10 * totW) / daysOn(mpW)) / 10 : '', totP, totW - totP]);

  // 2. Progress
  const ents = data.actuals.filter((e) => inRange(e.day, week, end));
  const early = earlyOf(data, derived); // Completed before the task's planned finish (src/logic/early.js)
  const statRow = (label, list) => [label, list.length, ...STAT.map((s) => list.filter((e) => e.status === s).length), list.filter((e) => early(e)).length || '', list.reduce((s, e) => s + (+e.crew || 0), 0) || ''];
  // Field log trade picker: one trade's entries, or all trades.
  const fieldTrades = [...new Set(ents.map((e) => e.trade || 'Not given'))].sort((a, b) => a.localeCompare(b));
  const ft = fieldTrades.includes(opts.fieldTrade) ? opts.fieldTrade : '';
  const entsF = ft ? ents.filter((e) => (e.trade || 'Not given') === ft) : ents;
  const byTrade = tally(entsF, (e) => e.trade).map(([t, l]) => statRow(t, l));
  // Field log by zone, broken down by trade (or by trade, broken down by zone): a total row per group, then its parts.
  const zKey = (e) => zoneLabel(e.zone), tKey = (e) => e.trade;
  const [outer, inner] = zoneMode === 'trade' ? [tKey, zKey] : [zKey, tKey];
  const byZone = []; const byZoneBold = [];
  tally(entsF, outer).forEach(([o, l]) => { byZoneBold.push(byZone.length); byZone.push(statRow(o, l)); tally(l, inner).forEach(([i, l2]) => byZone.push(statRow('   · ' + i, l2))); });

  // Days behind schedule: working days the task's forecast finish is past its baseline finish (pushes and extensions
  // carried through the schedule logic), or for a takt wagon-zone its forecast finish past its planned finish.
  const W = makeWorkdays(data.calendar, addDays(week, -900), addDays(week, 1200));
  const fcBy = new Map(derived.FC.rows.map((a) => [a.uid, a]));
  const cellOf = (wagon, zone) => derived.TP?.cells.find((c) => c.wagon === wagon && c.zone === zone);
  const slipOf = (e) => {
    if (e.wagon) { const c = cellOf(e.wagon, e.zone); return c ? { d: c.slip, fin: c.ff, base: c.pf } : null; }
    const a = e.activityUid != null ? fcBy.get(e.activityUid) : null;
    return a ? { d: W.idx(a.finish) - W.idx(a.baseFinish || a.finish), fin: a.finish, base: a.baseFinish || a.finish } : null;
  };
  const behindTxt = (sl) => (!sl ? 'Not linked to a schedule task' : sl.d > 0 ? `${sl.d} working day${sl.d === 1 ? '' : 's'}` : 'On schedule');
  const finTxt = (sl) => (!sl ? '' : sl.d > 0 ? `${fmt(sl.fin, 'shortY')} (baseline ${fmt(sl.base)})` : fmt(sl.fin, 'shortY'));
  const items = derived.items.filter((a) => a.category !== 'summary');
  const where = (a) => (a.zones?.length ? a.zones.map(zoneLabel).join(', ') : a.category === 'unplaced' ? 'Not placed' : a.area || 'Site');
  const sched = (a, what) => [where(a), a.name, a.path || '', a.trade || '', fmt(a.start, 'shortY'), fmt(a.finish, 'shortY'), a.shift > 0 ? `+${a.shift}d` : '', what];
  const schRows = [
    ...items.filter((a) => inRange(a.start, week, end)).map((a) => sched(a, 'Planned start')),
    ...items.filter((a) => inRange(a.finish, week, end) && !inRange(a.start, week, end)).map((a) => sched(a, 'Planned finish')),
  ];
  const doneLogged = ents.filter((e) => e.status === 'Completed');
  const earlyRows = doneLogged.filter((e) => early(e)).sort((x, y) => x.day.localeCompare(y.day)).map((e) => { const x = early(e); return [fmt(e.day, 'shortY'), zoneLabel(e.zone), (e.activityName || '').replace(/^Takt · /, '') + (e.wagon ? ' (takt)' : ''), e.trade || '', fmt(x.planned, 'shortY'), earlyTxt(x)]; });

  // 3. Delays
  const pushes = (data.adjustments || []).filter((x) => inRange(x.delayFrom, week, end) || (!x.delayFrom && inRange(localDay(x.at), week, end)));
  const pushRows = pushes.map((x) => [fmt(x.delayFrom || localDay(x.at), 'shortY'), x.name || String(x.target), x.days, x.reason, x.note || '']);
  const lost = ents.filter((e) => e.status === 'Not worked' || e.status === 'Partial / behind');
  const lostRows = lost.map((e) => { const sl = slipOf(e); return [fmt(e.day, 'shortY'), zoneLabel(e.zone), e.activityName || '', e.trade || '', e.status, behindTxt(sl), finTxt(sl), e.notes || '']; });
  // Substantial Completion is measured against the contract milestone date (projects.contract_completion).
  const contract = data.project.contractCompletion || '';
  const vsContract = (a) => { if (!contract || !/substantial completion/i.test(a.name)) return ''; const d = W.idx(a.finish) - W.idx(contract); return d > 0 ? `${d} working days late` : d < 0 ? `${-d} working days early` : 'On the contract date'; };
  const ms = keyMilestones(derived.FC.rows).map((a) => [a.name, /substantial completion/i.test(a.name) && contract ? fmt(contract, 'shortY') : '', fmt(a.baseFinish || a.finish, 'shortY'), fmt(a.finish, 'shortY'), vsContract(a), a.shift > 0 ? `+${a.shift} working days` : 'On baseline']);

  // 4. PPC
  const cm = data.commitments.filter((c) => c.week === week);
  const P = ppc(cm);
  const trend = Array.from({ length: 8 }, (_, i) => addDays(week, -7 * (7 - i))).map((w) => ({ w, ...ppc(data.commitments.filter((c) => c.week === w)) }));
  const misses = data.commitments.filter((c) => c.status === 'Not complete' && c.week >= trend[0].w && c.week <= week);
  const reasons = tally(misses, (c) => c.reason).sort((a, b) => b[1].length - a[1].length).map(([r, l]) => [r, l.length]);
  const ppcTrade = tally(cm, (c) => c.trade).map(([t, l]) => [t, pctTxt(ppc(l))]);
  const missRows = cm.filter((c) => c.status === 'Not complete').map((c) => [zoneLabel(c.zone), c.what, c.trade || '', c.reason || 'Not given']);

  // 5. Next week
  const nextRows = items.filter((a) => inRange(a.start, nextMon, nextEnd)).map((a) => [where(a), a.name, a.path || '', a.trade || '', fmt(a.start, 'shortY'), fmt(a.finish, 'shortY')]);
  const cons = data.constraints.filter((c) => c.status !== 'Cleared' && c.needBy <= nextEnd).sort((a, b) => a.needBy.localeCompare(b.needBy))
    .map((c) => [fmt(c.needBy, 'shortY'), zoneLabel(c.zone), c.activityName || '', c.trade || '', c.type, c.what, c.responsible || '', c.needBy < today ? 'Past need-by' : 'Due']);

  const statHead = (first) => [first, 'Entries', ...STAT, 'Completed ahead of schedule', 'Crew (sum)'];
  const sections = [
    { group: 'Manpower', name: 'Manpower', title: 'Manpower by trade', note: 'Site headcount from the Day screen. Avg/day counts only days with a number entered. Change = this week total minus last week total.',
      heads: ['Trade', ...cols.map((d) => DAYS[days.indexOf(d)] + ' ' + fmt(d)), 'Week total', 'Avg / day', 'Last week', 'Change'], rows: manRows, empty: 'No manpower recorded this week or last.' },
    { group: 'Progress', name: 'Progress by trade', title: ft ? `Field log: ${ft}` : 'Field log by trade', note: 'Entries logged on the Day screen this week. Pick a trade to see only its entries here and in the table below.', fieldPick: fieldTrades, heads: statHead('Trade'), rows: byTrade, empty: 'No field log entries this week.' },
    { group: 'Progress', name: zoneMode === 'trade' ? 'Progress trade-zone' : 'Progress zone-trade', toggle: 'zoneMode', fieldPick: fieldTrades, title: (zoneMode === 'trade' ? 'Field log by trade, then zone' : 'Field log by zone, then trade') + (ft ? ` (${ft} only)` : ''), note: 'Bold rows are the totals; the rows under each one break it down.', heads: statHead(zoneMode === 'trade' ? 'Trade / zone' : 'Zone / trade'), rows: byZone, bold: byZoneBold, empty: 'No field log entries this week.' },
    { group: 'Progress', name: 'Schedule this week', title: 'Schedule: planned starts and finishes this week', note: `Planned (forecast) dates from the schedule and takt plan. ${doneLogged.length} item${doneLogged.length === 1 ? '' : 's'} logged Completed in the field this week.`,
      heads: ['Zone', 'Activity', 'Schedule group', 'Trade', 'Start', 'Finish', 'Pushed', 'This week'], rows: schRows, empty: 'Nothing planned to start or finish this week.' },
    { group: 'Progress', name: 'Completed early', title: 'Completed ahead of schedule', note: 'Completed entries logged this week before the task\'s planned finish (imported schedule; takt: planned finish). Recorded only: later tasks keep their dates.', heads: ['Completed', 'Zone', 'Task', 'Trade', 'Planned finish', 'Ahead by'], rows: earlyRows, empty: 'Nothing completed ahead of schedule this week.' },
    { group: 'Delays', name: 'Pushes', title: 'Schedule pushes logged this week', heads: ['From', 'Activity', 'Working days', 'Reason', 'Note'], rows: pushRows, empty: 'No pushes logged this week.' },
    { group: 'Delays', name: 'Not worked', title: 'Not worked / partial (field log)', note: 'Days behind = working days the task\'s forecast finish is past its baseline finish (takt wagons: past their planned finish), including pushes and extensions carried through the schedule.', heads: ['Day', 'Zone', 'Activity', 'Trade', 'Status', 'Days behind schedule', 'Forecast finish', 'Notes'], rows: lostRows, empty: 'No Not worked or Partial entries this week.' },
    { group: 'Delays', name: 'Milestones', title: 'Key milestones: forecast vs contract', note: 'Forecast includes every push logged to date, carried through the schedule logic. Working days count the Alberta general holidays and shutdowns in the project calendar.', heads: ['Milestone', 'Contract date', 'Imported finish', 'Forecast finish', 'Forecast vs contract', 'Pushed since import'], rows: ms, empty: 'No Substantial Completion or Occupancy milestone in the schedule.' },
    { group: 'PPC', name: 'PPC trend', title: 'PPC, last 8 weeks', heads: ['Week of', 'PPC'], rows: trend.map((t) => [fmt(t.w, 'shortY'), pctTxt(t)]), empty: '' },
    { group: 'PPC', name: 'PPC by trade', title: 'PPC by trade, this week', heads: ['Trade', 'PPC'], rows: ppcTrade, empty: 'No commitments this week.' },
    { group: 'PPC', name: 'Missed', title: 'Missed commitments this week', heads: ['Zone', 'Commitment', 'Trade', 'Reason'], rows: missRows, empty: 'No missed commitments this week.' },
    { group: 'PPC', name: 'Miss reasons', title: 'Reasons for misses, last 8 weeks', heads: ['Reason', 'Count'], rows: reasons, empty: 'No misses recorded.' },
    { group: 'Next week', name: 'Next week starts', title: `Starting next week (week of ${fmt(nextMon, 'shortY')})`, heads: ['Zone', 'Activity', 'Schedule group', 'Trade', 'Start', 'Finish'], rows: nextRows, empty: 'Nothing planned to start next week.' },
    { group: 'Next week', name: 'Constraints', title: 'Open constraints due by end of next week', heads: ['Need by', 'Zone', 'Activity', 'Trade', 'Type', 'Constraint', 'Responsible', 'Status'], rows: cons, empty: 'No open constraints due.' },
  ];
  // Trades: a scorecard and every field-log entry, per trade.
  // Running this week by its forecast or its baseline dates (a pushed task still counts in the week it was due).
  const active = (a) => ((a.baseStart && a.baseStart < a.start ? a.baseStart : a.start) <= end) && a.finish >= week;
  const behindTasks = new Map(); // trade -> [{ name, where, d }]
  const addBehind = (t, x) => { if (!behindTasks.has(t)) behindTasks.set(t, []); behindTasks.get(t).push(x); };
  derived.FC.rows.filter((a) => a.category !== 'summary' && !a.milestone && +a.pct < 100 && !derived.doneOn?.has(String(a.uid)) && active(a) && a.trade).forEach((a) => {
    const d = W.idx(a.finish) - W.idx(a.baseFinish || a.finish);
    if (d > 0) a.trade.split(', ').filter((t) => t.toUpperCase() !== 'ALL').forEach((t) => addBehind(t, { name: a.name, d, where: where(a), fin: a.finish, base: a.baseFinish || a.finish }));
  });
  (derived.TP?.cells || []).filter((c) => c.trade && c.slip > 0 && c.fs <= end && c.ff >= week && !c.status.startsWith('complete')).forEach((c) => c.trade.split(', ').filter((t) => t && t.toUpperCase() !== 'ALL').forEach((t) => addBehind(t, { name: `${c.wname} (takt)`, d: c.slip, where: zoneLabel(c.zone), fin: c.ff, base: c.pf })));
  const scTrades = [...new Set([...ents.map((e) => e.trade).filter(Boolean), ...cm.map((c) => c.trade).filter(Boolean), ...behindTasks.keys()])].sort((a, b) => a.localeCompare(b));
  const scoreRows = scTrades.map((t) => {
    const l = ents.filter((e) => e.trade === t); const bt = behindTasks.get(t) || []; const P1 = ppc(cm.filter((c) => c.trade === t));
    const n = (st) => l.filter((e) => e.status === st).length;
    return [t, l.length, n('Worked as planned'), n('Partial / behind'), n('Not worked'), n('Completed'), l.filter((e) => early(e)).length || '', l.reduce((s2, e) => s2 + (+e.crew || 0), 0) || '', pctTxt(P1), bt.length, bt.reduce((s2, x) => s2 + x.d, 0), bt.length ? Math.max(...bt.map((x) => x.d)) : ''];
  });
  const detail = []; const detailHeads = [];
  tally(ents, (e) => e.trade).forEach(([t, l]) => {
    detailHeads.push(detail.length); detail.push([`${t} · ${l.length} entr${l.length === 1 ? 'y' : 'ies'}`]);
    l.slice().sort((a, b) => a.day.localeCompare(b.day) || String(a.zone).localeCompare(String(b.zone), undefined, { numeric: true })).forEach((e) => { const sl = slipOf(e); const ea = early(e); detail.push([fmt(e.day, 'wk'), zoneLabel(e.zone), e.activityName || (e.status === 'Unscheduled work' ? 'Unscheduled' : ''), ea ? `Completed ahead of schedule (${earlyTxt(ea)})` : e.status, e.crew ?? '', ea ? earlyTxt(ea) : behindTxt(sl), e.notes || '']); });
  });
  sections.push(
    { group: 'Trades', name: 'Trade scorecard', title: 'Trade scorecard, this week', note: 'Field log entries and crew logged this week, PPC on this week\'s commitments, and the trade\'s tasks running this week that are behind schedule (forecast finish past baseline, in working days).', heads: ['Trade', 'Entries', 'Worked as planned', 'Partial / behind', 'Not worked', 'Completed', 'Completed ahead of schedule', 'Crew (sum)', 'PPC', 'Tasks behind', 'Total days behind', 'Most days behind'], rows: scoreRows, empty: 'No trade activity this week.' },
    { group: 'Trades', name: 'Trade detail', title: 'Field log by trade: every entry this week', filter: 'trade', heads: ['Day', 'Zone', 'Task', 'Status', 'Crew', 'Days behind schedule', 'Notes'], rows: detail, groupRows: detailHeads, empty: 'No field log entries this week.' },
  );

  // Accountability: reliability to date, planned vs actual, and field log completeness (src/logic/accountability.js).
  const asOf = end < today ? end : today;
  const ctx = context(data, derived);
  const rel = reliability(ctx, data, derived, week, asOf);
  const pva = pvaForWeek(ctx, week, asOf);
  const checkDays = days.filter((d) => d <= asOf && isWorking(d, data.calendar));
  const perDay = missingLogs(ctx, data, derived, checkDays);
  const ms2 = missingSummary(ctx, data, perDay);
  const logOn = perDay.reduce((s2, x) => s2 + x.on.length, 0), logMiss = perDay.reduce((s2, x) => s2 + x.miss.length, 0);
  const fm = (l) => (l.length ? l.join(', ') : 'No foreman set up (supers)');
  const missRows2 = ms2.map((m) => [m.trade, fm(m.foremen), ...checkDays.map((d) => { const c = m.byDay.get(d); return c ? `${c[0] - c[1]} of ${c[0]}` : ''; }), `${m.on - m.miss} of ${m.on}`, m.pct == null ? '' : m.pct + '%', m.noMp]);
  const neverRows = []; const neverHeads = [];
  ms2.filter((m) => m.neverLogged.length).forEach((m) => {
    neverHeads.push(neverRows.length); neverRows.push([`${m.trade} · ${fm(m.foremen)}`]);
    m.neverLogged.forEach((x) => neverRows.push([zoneLabel(x.a.zones[0] || ''), x.a.category === 'takt' ? x.a.name.replace('Takt · ', '') + ' (takt)' : x.a.name, x.days]));
  });
  sections.push(
    { group: 'Trade reliability', name: 'Trade reliability', title: 'Trade reliability, project to date', note: `Everything logged in the app up to ${fmt(asOf, 'shortY')}. PPC trend: the last 8 weeks, oldest first (– = no commitments that week). Start/finish variance: working days the first logged work (or the Completed entry) was after (+) or before (–) the imported schedule's dates. Pushes and extensions count against the trade whose task they are on, not who caused them.`, heads: REL_HEADS, rows: rel.map(relRow), empty: 'Nothing logged for any trade yet.' },
    { group: 'Planned vs actual', name: 'Planned vs actual', title: 'Planned vs actual start and finish', note: 'Tasks that were first worked or logged Completed this week, plus tasks due to start this week or in the 3 weeks before that have no work logged. Baseline = the imported schedule\'s dates (takt: the planned takt dates), before pushes logged in the app. Actual start = first day logged Worked as planned, Partial or Completed; actual finish = the day logged Completed.', heads: PVA_HEADS, rows: pva.map(({ t, v }) => pvaRow(ctx, t, v)), empty: 'No tasks started, finished or due to start this week.' },
    { group: 'Field log completeness', name: 'Logs by day', title: 'Field log completeness: tasks logged by day', note: `Zone-specific and takt tasks the schedule has running each working day${asOf < end ? ` (up to ${fmt(asOf)})` : ''}, and how many of them have a field log entry covering that day (Not worked counts as logged). Last column: days the trade had scheduled work but no manpower count entered.`,
      heads: ['Trade', 'Foreman', ...checkDays.map((d) => fmt(d, 'wk')), 'Week', '% logged', 'Days with no manpower count'], rows: missRows2, empty: 'No zone or takt work scheduled on the days checked.' },
    { group: 'Field log completeness', name: 'Not logged all week', title: 'Scheduled all week, never logged', note: 'Zone and takt tasks scheduled on at least one day this week with no field log entry on any of those days.', heads: ['Zone', 'Task', 'Days scheduled this week'], rows: neverRows, groupRows: neverHeads, empty: 'Every scheduled task has at least one entry this week.' },
  );

  const kpis = [
    { v: totW, l: `Man-days this week (last week ${totP})` },
    { v: daysOn(mpW) ? Math.round(totW / daysOn(mpW)) : '—', l: 'Average daily headcount' },
    { v: P.pct == null ? '—' : P.pct + '%', l: `PPC (${P.done} of ${P.total})` },
    { v: pushes.length, l: 'Pushes logged', tone: pushes.length ? 'bad' : '' },
    { v: lost.length, l: 'Not worked / partial entries', tone: lost.length ? 'bad' : '' },
    { v: earlyRows.length, l: 'Completed ahead of schedule' },
    { v: logOn ? Math.round((100 * (logOn - logMiss)) / logOn) + '%' : '—', l: `Scheduled task-days logged (${logOn - logMiss} of ${logOn})`, tone: logOn && logMiss / logOn > 0.2 ? 'bad' : '' },
    { v: cons.filter((c) => c[7] === 'Past need-by').length, l: 'Constraints past need-by', tone: cons.some((c) => c[7] === 'Past need-by') ? 'bad' : '' },
  ];
  return { sections, kpis, end, raw: { ents, lost, slipOf, behindTxt, finTxt, behindTasks, items, where, nextMon, nextEnd, cm, ctx, perDay, ms2, asOf, checkDays } };
}

export default function Report() {
  const { data, derived, week, user } = useApp();
  const today = localToday();
  const [zoneMode, setZoneMode] = useState('zone');
  const [tradeF, setTradeF] = useState('');
  const [repTrade, setRepTrade] = useState('');
  const [fieldTrade, setFieldTrade] = useState('');
  const R = useMemo(() => buildWeekly(data, derived, week, today, { zoneMode, fieldTrade }), [data, derived, week, today, zoneMode, fieldTrade]);
  const report = () => {
    const summary = [['Measure', 'Value'], ...R.kpis.map((k) => [k.l, k.v])];
    return {
      title: `${data.project.code} ${data.project.name} · Weekly report`,
      subtitle: `Week of ${fmt(week, 'shortY')} – ${fmt(R.end, 'shortY')} · exported ${fmt(today, 'shortY')}${user?.name && user.role !== 'Visitor' ? ' by ' + user.name : ''}`,
      file: `${data.project.code}_Weekly-report_${week}`,
      sheets: [{ name: 'Summary', rows: summary, widths: [40, 16] },
        ...R.sections.map((s) => ({ name: s.name, note: [s.title, s.note].filter(Boolean).join(' — '), rows: [s.heads, ...(s.rows.length ? s.rows : [[s.empty || 'None']])], heads: s.rows.length ? (s.groupRows || []).map((i) => i + 1) : [] }))],
    };
  };
  const tl = tradeList(R);
  const rt = tl.includes(repTrade) ? repTrade : tl[0] || '';
  const tradeRep = () => buildTradeReport(data, derived, week, today, rt, user, R);
  let last = '';
  return (
    <section className="screen">
      <DateBar weekly />
      <div className="row"><span className="inline">Export this report to email:</span><button type="button" className="btn small" onClick={() => downloadXlsx(report())}>Excel (.xlsx)</button><button type="button" className="btn small" onClick={() => printReport(report())}>Print / PDF</button></div>
      <div className="card">
        <h3>Trade report</h3>
        <p className="note">One trade's week on its own: summary, record to date, field log, misses and days behind, planned vs actual, what wasn't logged, missed commitments, pushes and extensions, open constraints and next week's starts. Hand it out or attach it at the trade meeting.</p>
        {tl.length ? <div className="row"><label className="inline">Trade <select value={rt} onChange={(e) => setRepTrade(e.target.value)}>{tl.map((t) => <option key={t}>{t}</option>)}</select></label>
          <button type="button" className="btn small" onClick={() => { const r = tradeRep(); downloadDocx(tradeDocx(r), r.file); }}>Word (.docx)</button>
          <button type="button" className="btn small" onClick={() => printReport(tradeRep())}>Print / PDF</button>
          <button type="button" className="btn small" onClick={() => downloadXlsx(tradeRep())}>Excel (.xlsx)</button></div>
          : <Empty>No trade activity this week.</Empty>}
      </div>
      <div className="kpis">{R.kpis.map((k) => <Kpi key={k.l} v={k.v} l={k.l} tone={k.tone} />)}</div>
      {R.sections.map((s) => {
        const head = s.group !== last; last = s.group;
        return (
          <div className="card" key={s.name}>
            {head && <h2>{s.group}</h2>}
            <div className="card-h"><h3>{s.title}</h3>
              {s.toggle === 'zoneMode' && <div className="seg"><button type="button" className={zoneMode === 'zone' ? 'on' : ''} onClick={() => setZoneMode('zone')}>By zone, then trade</button><button type="button" className={zoneMode === 'trade' ? 'on' : ''} onClick={() => setZoneMode('trade')}>By trade, then zone</button></div>}
              {s.fieldPick && s.fieldPick.length > 0 && <label className="inline">Trade <select value={s.fieldPick.includes(fieldTrade) ? fieldTrade : ''} onChange={(e) => setFieldTrade(e.target.value)}><option value="">All trades</option>{s.fieldPick.map((t) => <option key={t}>{t}</option>)}</select></label>}
              {s.filter === 'trade' && s.rows.length > 0 && <label className="inline">Trade <select value={tradeF} onChange={(e) => setTradeF(e.target.value)}><option value="">All trades</option>{(s.groupRows || []).map((i) => { const t = s.rows[i][0].replace(/ · \d+ entr(y|ies)$/, ''); return <option key={t} value={t}>{t}</option>; })}</select></label>}</div>
            {s.note && <p className="note">{s.note}</p>}
            {s.rows.length ? (
              <div className="tbl-wrap"><table className="tbl"><thead><tr>{s.heads.map((h) => <th key={h}>{h}</th>)}</tr></thead>
                <tbody>{s.rows.map((r, i) => {
                  if (s.filter === 'trade' && tradeF) { const g = [...(s.groupRows || [])].reverse().find((x) => x <= i); if (s.rows[g][0].replace(/ · \d+ entr(y|ies)$/, '') !== tradeF) return null; }
                  if ((s.groupRows || []).includes(i)) return <tr key={i} className="tot"><td colSpan={s.heads.length}><b>{r[0]}</b></td></tr>;
                  const bold = r[0] === 'All trades' || (s.bold || []).includes(i);
                  return <tr key={i} className={bold ? 'tot' : undefined}>{r.map((c, j) => <td key={j} style={j === 0 && String(c).startsWith('   · ') ? { paddingLeft: 22 } : undefined}>{bold && j === 0 ? <b>{c}</b> : j === 0 ? String(c).replace(/^ {3}· /, '') : c}</td>)}</tr>;
                })}</tbody></table></div>
            ) : <Empty>{s.empty}</Empty>}
          </div>
        );
      })}
    </section>
  );
}
