// One trade's weekly report: its numbers for the week, its record to date, and its open items.
// Built from the Weekly report's data (R = buildWeekly(...)), so the two always agree.
// Exported as Word (.docx), Print / PDF or Excel, to hand out or attach at the trade meeting.
import { addDays, fmt } from './dates.js';
import { zoneLabel } from '../ui/forms.jsx';
import { isExtension } from './forecast.js';
import { hasTrade, NO_TRADE, pctTxt, pvaForWeek, pvaRow, PVA_HEADS, reliability, relRow, REL_HEADS, missingSummary } from './accountability.js';
import { ppc } from './schedule.js';
import { earlyOf, earlyTxt } from './early.js';

export function tradeList(R) {
  const s = new Set();
  R.raw.ents.forEach((e) => e.trade && s.add(e.trade));
  R.raw.cm.forEach((c) => c.trade && s.add(c.trade));
  R.raw.behindTasks.forEach((_, t) => s.add(t));
  R.raw.ms2.forEach((m) => s.add(m.trade));
  s.delete(NO_TRADE);
  return [...s].sort((a, b) => a.localeCompare(b));
}

export function buildTradeReport(data, derived, week, today, trade, user, R) {
  const { ents, slipOf, behindTxt, finTxt, behindTasks, items, where, nextMon, nextEnd, ctx, perDay, asOf } = R.raw;
  const end = addDays(week, 6);
  const mine = ents.filter((e) => e.trade === trade).sort((a, b) => a.day.localeCompare(b.day) || String(a.zone).localeCompare(String(b.zone), undefined, { numeric: true }));
  const lost = mine.filter((e) => e.status === 'Not worked' || e.status === 'Partial / behind');
  const bt = (behindTasks.get(trade) || []).slice().sort((a, b) => b.d - a.d);
  const cmW = data.commitments.filter((c) => c.week === week && c.trade === trade);
  const rel = reliability(ctx, data, derived, week, asOf, trade)[0];
  const ms = missingSummary(ctx, data, perDay, trade)[0];
  const pva = pvaForWeek(ctx, week, asOf, trade);
  const from8 = addDays(week, -49);
  const missed = data.commitments.filter((c) => c.trade === trade && c.status === 'Not complete' && c.week >= from8 && c.week <= week).sort((a, b) => b.week.localeCompare(a.week));
  const itemOf = (target) => ctx.byKey.get(String(target));
  const changes = [
    ...(data.adjustments || []).filter((x) => hasTrade(itemOf(x.target)?.trade, trade)).map((x) => ({ day: x.delayFrom || (x.at || '').slice(0, 10), name: x.name || itemOf(x.target)?.name || String(x.target), type: isExtension(x) ? 'Extension (in schedule)' : 'Push', days: x.days, reason: x.reason.replace(/^Extended: /, ''), note: x.note || '' })),
    ...(data.extRequests || []).filter((x) => hasTrade(x.trade, trade) && x.status !== 'Approved').map((x) => ({ day: (x.requestedAt || '').slice(0, 10), name: x.name, type: `Extension request (${x.status})`, days: x.days, reason: x.reason || '', note: x.note || '' })),
  ].filter((x) => x.day >= from8 && x.day <= end).sort((a, b) => b.day.localeCompare(a.day));
  const cons = data.constraints.filter((c) => c.trade === trade && c.status !== 'Cleared').sort((a, b) => a.needBy.localeCompare(b.needBy));
  const next = items.filter((a) => hasTrade(a.trade, trade) && a.start >= nextMon && a.start <= nextEnd).sort((a, b) => a.start.localeCompare(b.start));
  const fm = ctx.foremen(trade);
  const early = earlyOf(data, derived);
  const done = mine.filter((e) => early(e));
  const isMine = (a) => hasTrade(a.trade, trade);
  const nl = new Map(); // task uid -> { a, on, miss }
  perDay.forEach(({ on, miss }) => {
    on.filter(isMine).forEach((a) => { const x = nl.get(a.uid) || { a, on: 0, miss: 0 }; x.on++; nl.set(a.uid, x); });
    miss.filter(isMine).forEach((a) => { nl.get(a.uid).miss++; });
  });
  const notLogged = [...nl.values()].filter((x) => x.miss).sort((x, y) => y.miss - x.miss).map((x) => [zoneLabel(x.a.zones[0] || ''), x.a.category === 'takt' ? x.a.name.replace('Takt · ', '') + ' (takt)' : x.a.name, x.on, x.miss]);

  const summary = [
    ['Field log entries this week', mine.length],
    ['Worked as planned / partial / not worked / completed', ['Worked as planned', 'Partial / behind', 'Not worked', 'Completed'].map((s) => mine.filter((e) => e.status === s).length).join(' / ')],
    ['Completed ahead of schedule this week', done.length ? `${done.length} (${done.map((e) => earlyTxt(early(e)).replace(' working', '')).join(', ')})` : 0],
    ['Crew logged this week (sum of entries)', mine.reduce((s, e) => s + (+e.crew || 0), 0)],
    ['PPC this week', pctTxt(ppc(cmW))],
    ['PPC to date', rel ? pctTxt(rel.ppc) : '—'],
    ['Tasks running this week that are behind schedule', bt.length ? `${bt.length} (total ${bt.reduce((s, x) => s + x.d, 0)} working days, most ${bt[0].d})` : 0],
    ['Scheduled task-days logged this week', ms ? `${ms.on - ms.miss} of ${ms.on}${ms.pct != null ? ` (${ms.pct}%)` : ''}` : 'No zone or takt work scheduled'],
    ['Days with scheduled work but no manpower count', ms ? ms.noMp : 0],
    ['Open constraints', cons.length ? `${cons.length} (${cons.filter((c) => c.needBy < today).length} past need-by)` : 0],
  ];
  const sheets = [
    { name: 'Summary', title: 'This week', rows: [['Measure', 'Value'], ...summary], widths: [50, 40] },
    { name: 'Record to date', title: 'Record to date', note: `Everything logged in the app up to ${fmt(asOf, 'shortY')}. PPC trend: last 8 weeks, oldest first. Variance: working days after (+) or before (–) the imported schedule's dates.`,
      rows: [['Measure', 'Value'], ...(rel ? REL_HEADS.slice(1).map((h, i) => [h, relRow(rel)[i + 1]]) : [['Nothing logged yet', '']])], widths: [40, 50] },
    { name: 'Field log', title: 'Field log this week', rows: [['Day', 'Zone', 'Task', 'Status', 'Crew', 'Days behind schedule', 'Notes'], ...(mine.length ? mine.map((e) => { const ea = early(e); return [fmt(e.day, 'wk'), zoneLabel(e.zone), e.activityName || (e.status === 'Unscheduled work' ? 'Unscheduled' : ''), ea ? 'Completed ahead of schedule' : e.status, e.crew ?? '', ea ? earlyTxt(ea) : behindTxt(slipOf(e)), e.notes || '']; }) : [['No entries this week.']])] },
    { name: 'Not worked - partial', title: 'Not worked / partial this week', rows: [['Day', 'Zone', 'Task', 'Status', 'Days behind schedule', 'Forecast finish', 'Notes'], ...(lost.length ? lost.map((e) => { const sl = slipOf(e); return [fmt(e.day, 'shortY'), zoneLabel(e.zone), e.activityName || '', e.status, behindTxt(sl), finTxt(sl), e.notes || '']; }) : [['None this week.']])] },
    { name: 'Behind schedule', title: 'Tasks running this week that are behind schedule', note: 'Forecast finish past the baseline finish (takt: past the planned finish), in working days, including pushes and extensions carried through the schedule.',
      rows: [['Zone', 'Task', 'Baseline finish', 'Forecast finish', 'Days behind'], ...(bt.length ? bt.map((x) => [x.where || '', x.name, fmt(x.base, 'shortY'), fmt(x.fin, 'shortY'), x.d]) : [['None.']])] },
    { name: 'Planned vs actual', title: 'Planned vs actual start and finish', note: 'Tasks first worked or completed this week, and tasks due to start this week or in the 3 weeks before with no work logged.',
      rows: [PVA_HEADS.filter((h) => h !== 'Trade'), ...(pva.length ? pva.map(({ t, v }) => pvaRow(ctx, t, v).filter((_, i) => i !== 2)) : [['None this week.']])] },
    { name: 'Not logged', title: 'Scheduled but not logged this week', note: 'Zone and takt tasks scheduled this week with days that have no field log entry (Not worked counts as logged).',
      rows: [['Zone', 'Task', 'Days scheduled', 'Days not logged'], ...(notLogged.length ? notLogged : [[ms ? 'Everything scheduled was logged.' : 'No zone or takt work scheduled for this trade this week.']])] },
    { name: 'Missed commitments', title: 'Missed commitments, last 8 weeks', rows: [['Week of', 'Zone', 'Commitment', 'Reason'], ...(missed.length ? missed.map((c) => [fmt(c.week, 'shortY'), zoneLabel(c.zone), c.what, c.reason || 'Not given']) : [['None.']])] },
    { name: 'Pushes - extensions', title: 'Pushes and extensions on this trade\'s tasks, last 8 weeks', rows: [['Date', 'Task', 'Type', 'Working days', 'Reason', 'Note'], ...(changes.length ? changes.map((x) => [fmt(x.day, 'shortY'), x.name, x.type, x.days, x.reason, x.note]) : [['None.']])] },
    { name: 'Open constraints', title: 'Open constraints', rows: [['Need by', 'Zone', 'Activity', 'Type', 'Constraint', 'Responsible', 'Status'], ...(cons.length ? cons.map((c) => [fmt(c.needBy, 'shortY'), zoneLabel(c.zone), c.activityName || '', c.type, c.what, c.responsible || '', c.needBy < today ? 'Past need-by' : 'Open']) : [['None.']])] },
    { name: 'Starting next week', title: `Starting next week (week of ${fmt(nextMon, 'shortY')})`, rows: [['Zone', 'Task', 'Start', 'Finish'], ...(next.length ? next.map((a) => [where(a), a.category === 'takt' ? a.name.replace('Takt · ', '') + ' (takt)' : a.name, fmt(a.start, 'shortY'), fmt(a.finish, 'shortY')]) : [['Nothing starting.']])] },
  ];
  return {
    title: `${data.project.code} ${data.project.name} · ${trade}`,
    subtitle: `Trade report, week of ${fmt(week, 'shortY')} – ${fmt(end, 'shortY')}${fm.length ? ` · Foreman: ${fm.join(', ')}` : ''} · prepared ${fmt(today, 'shortY')}${user?.name && user.role !== 'Visitor' ? ' by ' + user.name : ''}`,
    file: `${data.project.code}_${trade.replace(/[^\w-]+/g, '-')}_${week}`,
    sheets: sheets.map((s) => ({ ...s, name: s.name, note: [s.title, s.note].filter(Boolean).join(' — ') })),
    raw: sheets,
  };
}

// Word version: same content, headings and tables in the trade meeting agenda's style.
export function tradeDocx(rep) {
  const blocks = [{ h: 1, text: rep.title }, { p: [{ t: rep.subtitle, c: '515151' }] }];
  rep.raw.forEach((s) => {
    blocks.push({ h: 2, text: s.title });
    if (s.note) blocks.push({ p: [{ t: s.note, i: true, c: '515151' }] });
    const [heads, ...rows] = s.rows;
    const n = heads.length;
    blocks.push({ table: { heads, rows: rows.map((r) => (r.length === 1 && n > 1 ? { span: r[0] } : r)), widths: s.widths } });
  });
  return blocks;
}
