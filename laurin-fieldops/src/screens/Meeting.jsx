import React, { useMemo, useState } from 'react';
import { useApp } from '../store.jsx';
import { Drawer, Empty, Field, Kpi } from '../ui/parts.jsx';
import { ZoneSelect, zoneLabel } from '../ui/forms.jsx';
import { CTYPES, REASONS, isFor, ppc } from '../logic/schedule.js';
import { addDays, fmt, isWorking, localToday, mondayOf, parse, shutdownOn } from '../logic/dates.js';
import { downloadDocx } from '../logic/docx.js';

// Weekly trade meeting: the agenda Peter runs at the zone maps (WCHS Weekly Trade Meeting Agenda, Nov 18, 2026),
// with each item's talking points pulled from the dashboard. The same content downloads as a Word file.
// The meeting is on Wednesdays (Peter, Dec 16, 2026). Review = the 7 days before the meeting (Wed to Tue);
// plan = the meeting Wednesday to the next Tuesday; make-ready = tasks starting in the 2 weeks from the meeting.
// Check-offs at the meeting write straight to the app: done / not done on last week's wagons (field log) and
// commitments, ready checks (ready_checks, 019) with constraints raised from them, this week's commitments
// (Weekly plan, filed under the Monday of the meeting week, due the next Tuesday), and closing roadblocks.
// Safety, deliveries, inspections, roadblocks and parking-lot items are entered here (meeting_items, 018_meeting_items.sql).

export const KINDS = {
  safety: { label: 'Safety item', plural: 'Safety items', date: 'Date (optional)' },
  delivery: { label: 'Delivery', plural: 'Deliveries', date: 'Delivery date' },
  inspection: { label: 'Inspection', plural: 'Inspections', date: 'Inspection date' },
  roadblock: { label: 'Roadblock', plural: 'Roadblocks', date: 'Solve by' },
  parking: { label: 'Parking-lot item', plural: 'Parking lot', date: 'Due (optional)' },
};
export const READY = [['labour', 'L', 'Labour', 'Labour / crew'], ['materials', 'M', 'Materials', 'Material delivery'], ['equipment', 'E', 'Equipment', 'Equipment'], ['tools', 'T', 'Tools', 'Equipment'], ['permissions', 'P', 'Permissions', 'Permit']];
export const MTG = 'Trade meeting ';
// The key a ready check is saved under: the schedule UID, or the takt cell ('tk:wagon|zone').
export const readyKey = (a) => String(a.uid);
const readyTxt = (rc) => READY.map(([k, l]) => (rc?.[k] ? '☑' : '☐') + l).join(' ');
// Where a commitment or constraint is filed: the task's first zone, its unplaced bucket, or the site.
const zoneKeyOf = (a) => (a.zones?.length ? a.zones[0] : a.category === 'unplaced' && a.bucket ? 'bucket:' + a.bucket : 'site');
const linkOf = (a) => ({ activityUid: a.category !== 'takt' ? a.uid : null, wagon: a.category === 'takt' ? a.wagon : '', activityName: a.name });
// The meeting's own field-log entry on a takt wagon-zone (Done / Not done).
export const meetingLog = (data, c, D) => data.actuals.find((e) => e.wagon === c.wagon && e.zone === c.zone && e.day === D && (e.notes || '').startsWith(MTG));
const range = (a, b) => `${fmt(a)} – ${fmt(b, 'shortY')}`;
const inR = (d, a, b) => !!d && d >= a && d <= b;
const where = (a) => (a.zones?.length ? a.zones.map(zoneLabel).join(', ') : a.category === 'unplaced' ? a.bucket || 'Not placed' : a.area || 'Site');
const dayTxt = (d) => (d ? fmt(d, 'wk') : '');

// The agenda (60 min) table and the fixed text, as written in the Nov 18 agenda.
const AGENDA = [
  ['0:00', '5', 'Safety and site logistics', 'Hazards by zone for the week; deliveries, elevator, parking and laydown; inspections due', 'Safety items and deliveries posted'],
  ['0:05', '8', "Last week's commitments", 'Each foreman reports, zone by zone, wagon done or not done, with a one-line reason for any miss', 'Misses and reasons listed; roadblocks raised'],
  ['0:13', '10', 'Walk the zone maps', 'Facilitator walks each train in plan order. Each trade states its current zone and next zone and confirms this week\'s hand-offs', 'Zone sequence for the week confirmed'],
  ['0:23', '15', 'Make-ready: 6-week look-ahead', 'For every task starting in the next 2 weeks, confirm labour, materials, equipment, tools and permissions. Name each constraint with an owner and a need-by date', 'Tasks marked ready or not ready; constraint log updated'],
  ['0:38', '14', 'Roadblocks', 'Take roadblocks in order of impact on a train. The trades involved solve them at the map', 'Each roadblock has an owner and a date'],
  ['0:52', '5', 'Commitments for the week', 'Each trade gives a verbal commitment for its zone and wagon. PMs confirm the support they will provide', "Commitments recorded for next week's check"],
  ['0:57', '3', 'Parking lot and close', 'Assign owners to parked items; ask what to change for next week', 'Parking-lot owners named'],
];
const QUESTIONS = ['Is the previous wagon finished and the zone ready for you?', 'Who is in the zone this week and next?', 'What do you need to start or finish your wagon?', 'What could stop the wagon behind you?'];
const RULES = [
  'Talk to the map. Point at the zone, not at a schedule printout.',
  'Spend the time on removing roadblocks, not on start dates and labour counts (pull planning guide, p. 91).',
  'Keep constraints and roadblocks as two lists. Constraints are known ahead and cleared in make-ready; roadblocks are tracked daily (p. 34).',
  'Get a verbal commitment from each trade (p. 49).',
  'A problem between two trades goes to the parking lot and is solved right after the meeting.',
];

// The meeting Wednesday for a date: that day if it is a Wednesday, otherwise the next Wednesday.
export const meetingDay = (day) => addDays(day, (3 - parse(day).getUTCDay() + 7) % 7);
export function meetingWeeks(D) {
  return { ws: D, we: addDays(D, 6), rs: addDays(D, -7), re: addDays(D, -1), mr: addDays(D, 13) };
}

// Everything the meeting needs, as sections of blocks. The screen and the Word file render the same blocks.
export function buildMeeting(data, derived, day, today) {
  const D = meetingDay(day);
  const { ws, we, rs, re, mr } = meetingWeeks(D);
  const ready = data.readyChecks || {};
  const cal = data.calendar;
  const wdays = (a, n) => Array.from({ length: n }, (_, i) => addDays(a, i)).filter((d) => isWorking(d, cal));
  const planDays = wdays(ws, 7), reviewDays = wdays(rs, 7);
  const shut = [...new Set(Array.from({ length: 7 }, (_, i) => shutdownOn(addDays(ws, i), cal)?.name).filter(Boolean))];
  const TP = derived.TP;
  const items = derived.items.filter((a) => a.category !== 'summary');
  const open = (k) => (data.meetingItems || []).filter((m) => m.kind === k && m.status !== 'Closed');
  const mi = (k, upTo) => open(k).filter((m) => !upTo || !m.day || m.day <= upTo).sort((a, b) => (a.day || '9').localeCompare(b.day || '9'));
  const cOpen = data.constraints.filter((c) => c.status !== 'Cleared');
  const sections = [];

  // 1. Safety and site logistics
  const safety = mi('safety', we), deliv = mi('delivery', we), insp = mi('inspection', we);
  const schedInsp = items.filter((a) => /inspect|\btest|notify owner/i.test(a.name) && a.pct < 100 && (inR(a.start, ws, we) || inR(a.finish, ws, we) || (a.start < ws && a.finish > we)));
  const logiCons = cOpen.filter((c) => ['Material delivery', 'Inspection / approval', 'Permit', 'Space / access'].includes(c.type) && c.needBy <= mr);
  sections.push({ key: 'safety', ...sec(0), blocks: [
    { kind: 'table', input: 'safety', title: 'Safety items', heads: ['Zone', 'Hazard / item', 'Owner', 'Date'], widths: [2, 6, 2.2, 1.6], rows: safety.map((m) => [zoneLabel(m.zone || 'site'), m.what + (m.note ? '\n' + m.note : ''), m.owner || '', dayTxt(m.day)]), empty: 'None entered.' },
    { kind: 'table', input: 'delivery', title: `Deliveries to ${fmt(we)} (elevator, parking, laydown)`, heads: ['Date', 'Delivery', 'Zone / laydown', 'Owner', 'Notes'], widths: [1.5, 4, 2, 2, 3], rows: deliv.map((m) => [dayTxt(m.day), m.what, m.zone ? zoneLabel(m.zone) : '', m.owner || '', m.note || '']), empty: 'None entered.' },
    { kind: 'table', input: 'inspection', title: `Inspections to ${fmt(we)}`, heads: ['Date', 'Inspection', 'Zone', 'Owner', 'Notes'], widths: [1.5, 4, 2, 2, 3], rows: insp.map((m) => [dayTxt(m.day), m.what, m.zone ? zoneLabel(m.zone) : '', m.owner || '', m.note || '']), empty: 'None entered.' },
    { kind: 'table', title: 'From the schedule: tests and inspections in the plan week', note: 'Schedule tasks with "inspect", "test" or "notify owner" in their name that are active in the plan week. Matched by name only, so check the list.', heads: ['Start', 'Finish', 'Zone', 'Task', 'Trade'], widths: [1.4, 1.4, 1.8, 5, 2.4], rows: schedInsp.sort((a, b) => a.start.localeCompare(b.start)).map((a) => [fmt(a.start), fmt(a.finish), where(a), a.name, a.trade || '']), empty: 'None in the schedule.' },
    { kind: 'table', title: `Open constraints on deliveries, inspections, permits and access, need-by to ${fmt(mr)}`, heads: ['Need by', 'Zone', 'Type', 'Constraint', 'Responsible'], widths: [1.5, 1.8, 2.2, 5, 2], rows: logiCons.sort((a, b) => a.needBy.localeCompare(b.needBy)).map((c) => [fmt(c.needBy) + (c.needBy < today ? '\nPast need-by' : ''), zoneLabel(c.zone), c.type, c.what, c.responsible || '']), empty: 'None.' },
  ] });

  // 2. Last week's commitments
  // Commitments made at last week's meeting (filed under that week's Monday) and any entered on the Weekly plan for it.
  const cm = data.commitments.filter((c) => c.week === mondayOf(rs)); const P = ppc(cm);
  const ents = data.actuals.filter((e) => inR(e.day, rs, re));
  const lost = ents.filter((e) => e.status === 'Not worked' || e.status === 'Partial / behind').sort((a, b) => a.day.localeCompare(b.day) || String(a.zone).localeCompare(String(b.zone)));
  const due = TP ? TP.cells.filter((c) => inR(c.ff, rs, re)).sort((a, b) => a.trainName.localeCompare(b.trainName) || a.ff.localeCompare(b.ff) || a.i - b.i) : [];
  const doneTxt = (c) => { const m = meetingLog(data, c, D); if (m) return m.status === 'Completed' ? 'Done (confirmed at meeting)' : 'Not done: ' + m.notes.replace(/^Trade meeting [^:]*: ?/, ''); return c.status === 'complete' ? 'Done (logged)' : c.status === 'complete-s' ? 'Done per schedule' : 'Not logged done'; };
  sections.push({ key: 'last', ...sec(1), blocks: [
    { kind: 'p', text: `Review week ${range(rs, re)} (${reviewDays.length} working day${reviewDays.length === 1 ? '' : 's'}). PPC ${P.pct == null ? 'not tracked this week (no commitments entered on the Weekly plan screen)' : `${P.pct}% (${P.done} of ${P.total} commitments complete)`}. Field log: ${ents.length} entr${ents.length === 1 ? 'y' : 'ies'}, ${ents.filter((e) => e.status === 'Completed').length} Completed, ${lost.length} Not worked or Partial.` },
    { kind: 'table', widget: 'due', items: due, D, title: 'Takt wagons due to leave a zone in the review week', note: 'Forecast finish in the review week. Ask each foreman: done or not done, and the reason for a miss.', heads: ['Train', 'Zone', 'Wagon', 'Trade', 'Forecast finish', 'Status', 'Reason if missed'], widths: [2.2, 1.4, 2.6, 2, 1.4, 1.6, 2.4], rows: due.map((c) => [c.trainName, c.zone, `W${c.i + 1} ${c.wname}`, c.trade, fmt(c.ff), doneTxt(c) + (c.slip > 0 ? `\n+${c.slip}d behind plan` : ''), '']), empty: 'No takt wagon was due to leave a zone this week.' },
    { kind: 'table', widget: 'cmReview', items: cm, title: `Commitments made for the week of ${fmt(mondayOf(rs))}`, heads: ['Zone', 'Commitment', 'Trade', 'Status', 'Reason'], widths: [1.6, 5, 2.2, 1.6, 2.6], rows: cm.map((c) => [zoneLabel(c.zone), c.what, c.trade || '', c.status, c.reason || '']), empty: 'No commitments were made at last week\'s meeting or entered for that week.' },
    { kind: 'table', title: 'Field log: Not worked or Partial', heads: ['Day', 'Zone', 'Activity', 'Trade', 'Status', 'Notes'], widths: [1.4, 1.5, 3, 2, 1.6, 3.5], rows: lost.map((e) => [fmt(e.day, 'wk'), zoneLabel(e.zone), e.activityName || '', e.trade || '', e.status, e.notes || '']), empty: 'None logged.' },
  ] });

  // 3. Walk the zone maps
  const trainBlocks = !TP ? [{ kind: 'p', text: 'No takt plan is set up.' }] : TP.trains.flatMap((tr) => {
    const rows = tr.wagons.map((w, i) => {
      const mine = tr.cells.filter((c) => c.wagon === w.id && c.ff >= c.fs).sort((a, b) => a.fs.localeCompare(b.fs));
      const now = mine.filter((c) => c.fs <= we && c.ff >= ws);
      const next = mine.find((c) => c.fs > we);
      const last = mine[mine.length - 1];
      const st = now.length ? now.map((c) => `${c.zone} (${fmt(c.fs)}–${fmt(c.ff)})${c.blocked ? ' ⚠ constraint' : ''}${c.slip > 0 ? ` +${c.slip}d` : ''}`).join('\n')
        : last && last.ff < ws ? 'Finished all zones' : mine[0] && mine[0].fs > we ? 'Not started' : 'Between zones';
      return [`W${i + 1}`, w.name, w.trade || '', st, next ? `${next.zone} ${fmt(next.fs)}` : '—'];
    });
    return [{ kind: 'table', title: `${tr.name}: zones in order ${tr.train.join(', ')}`, note: `Forecast finish ${fmt(tr.forecastEnd, 'shortY')}${tr.slipEnd > 0 ? `, ${tr.slipEnd} working days behind plan` : ', on plan'}.`, heads: ['Wagon', 'Name', 'Trade', `Zone(s) in the plan week`, 'Next zone'], widths: [0.9, 3, 2.2, 4, 2], rows, empty: '' }];
  });
  const trainZones = new Set(TP ? TP.trains.flatMap((t) => t.train) : []);
  const other = new Map();
  items.filter((a) => a.category !== 'takt' && !a.milestone && a.pct < 100 && a.start <= we && a.finish >= ws && a.zones?.length && a.zones.some((z) => !trainZones.has(z)))
    .forEach((a) => { const k = a.zones.filter((z) => !trainZones.has(z)).join(', '); if (!other.has(k)) other.set(k, []); other.get(k).push(a); });
  sections.push({ key: 'walk', ...sec(2), blocks: [
    { kind: 'p', text: TP ? `Takt is ${TP.T} working days per zone, so in a 5-day week each wagon hands off about one zone. Plan week ${range(ws, we)}: ${planDays.length} working day${planDays.length === 1 ? '' : 's'}${shut.length ? ` (${shut.join(', ')})` : ''}.` : '' },
    ...trainBlocks,
    { kind: 'table', title: 'Other work in the plan week (zones not in a takt train)', heads: ['Zone', 'Work this week'], widths: [2.2, 10], rows: [...other].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })).map(([z, l]) => [z, l.map((a) => `${a.name}${a.trade ? ' (' + a.trade + ')' : ''}`).join('\n')]), empty: 'None.' },
    { kind: 'numbers', title: 'At each zone, ask', items: QUESTIONS },
    { kind: 'p', text: 'Room placards carry WIP and HOLD boxes. What is said at the map should match them.' },
  ] });

  // 4. Make-ready
  const mrItems = items.filter((a) => inR(a.start, ws, mr) && a.pct < 100 && !a.milestone).sort((a, b) => a.start.localeCompare(b.start) || where(a).localeCompare(where(b), undefined, { numeric: true }));
  const consFor = (a) => cOpen.filter((c) => (a.category === 'takt' ? c.wagon === a.wagon && c.zone === a.zones[0] : c.activityUid === a.uid));
  sections.push({ key: 'ready', ...sec(3), blocks: [
    { kind: 'table', widget: 'ready', items: mrItems, title: `Tasks starting ${range(ws, mr)} (${mrItems.length})`, note: 'Crew is the planned crew size (Miro pull plan, editable on By trade). Ready?: tick L labour, M materials, E equipment, T tools, P permissions as each is confirmed.', heads: ['Start', 'Zone', 'Task', 'Trade', 'Crew', 'Open constraints', 'Ready?'], widths: [1.1, 1.5, 3.4, 2.1, 0.9, 2.6, 1.9],
      rows: mrItems.map((a) => [fmt(a.start), where(a), a.name.replace(/^Takt · /, ''), a.trade || '', data.crews?.[a.uid]?.crew ?? '', consFor(a).map((c) => `${c.what} (${c.responsible || 'no owner'}, ${fmt(c.needBy)})`).join('\n'), readyTxt(ready[readyKey(a)])]), empty: 'Nothing starts in the next 2 weeks.' },
    { kind: 'table', title: `Constraints log: ${cOpen.length} open`, heads: ['Need by', 'Zone', 'Activity', 'Type', 'Constraint', 'Responsible'], widths: [1.4, 1.5, 2.6, 2, 3.4, 2], rows: cOpen.slice().sort((a, b) => a.needBy.localeCompare(b.needBy)).map((c) => [fmt(c.needBy) + (c.needBy < today ? '\nPast need-by' : ''), zoneLabel(c.zone), c.activityName || '', c.type, c.what, c.responsible || '']), empty: 'No open constraints.' },
  ] });

  // 5. Roadblocks
  const rb = mi('roadblock');
  const ext = (data.extRequests || []).filter((x) => x.status === 'Pending');
  const behind = TP ? TP.cells.filter((c) => c.fs <= we && c.ff >= ws && !c.status.startsWith('complete') && (c.slip > 0 || c.blocked)).sort((a, b) => b.slip - a.slip) : [];
  const pushes = (data.adjustments || []).filter((x) => inR(x.delayFrom || (x.at || '').slice(0, 10), rs, re));
  sections.push({ key: 'road', ...sec(4), blocks: [
    { kind: 'table', input: 'roadblock', title: 'Roadblock list', heads: ['Raised', 'Zone', 'Roadblock', 'Impact on train', 'Owner', 'Solve by'], widths: [1.3, 1.5, 4, 2.4, 1.8, 1.4], rows: rb.map((m) => [fmt((m.at || '').slice(0, 10)), m.zone ? zoneLabel(m.zone) : '', m.what, m.note || '', m.owner || '', m.day ? fmt(m.day) : '']), empty: 'None open.' },
    { kind: 'table', title: 'From the dashboard: wagons behind plan or blocked in the plan week', heads: ['Train', 'Zone', 'Wagon', 'Trade', 'Behind', 'Open constraint'], widths: [2.2, 1.4, 2.6, 2, 1.2, 3], rows: behind.map((c) => [c.trainName, c.zone, `W${c.i + 1} ${c.wname}`, c.trade, c.slip > 0 ? `+${c.slip}d` : '', c.cons.map((k) => k.what).join('\n')]), empty: 'None.' },
    { kind: 'table', title: 'Extension requests waiting for a decision', heads: ['Trade', 'Task', 'Days', 'Reason', 'Note'], widths: [2, 4, 0.9, 2.6, 3], rows: ext.map((x) => [x.trade || '', x.name || '', `+${x.days}`, x.reason || '', x.note || '']), empty: 'None.' },
    { kind: 'table', title: 'Schedule pushes logged in the review week', heads: ['From', 'Task', 'Working days', 'Reason', 'Note'], widths: [1.4, 4, 1.2, 2.6, 3], rows: pushes.map((x) => [fmt(x.delayFrom || (x.at || '').slice(0, 10)), x.name || String(x.target), x.days, x.reason || '', x.note || '']), empty: 'None.' },
  ] });

  // 6. Commitments for the week: every task with work in the plan week, by trade. Ticked = a commitment exists.
  const cmWeek = mondayOf(ws);
  const cmNext = data.commitments.filter((c) => c.week === cmWeek);
  const planTasks = items.filter((a) => a.pct < 100 && !a.milestone && a.trade && planDays.some((d) => a.start <= d && a.finish >= d));
  const byTrade = new Map();
  planTasks.forEach((a) => a.trade.split(', ').forEach((t) => { if (t.toUpperCase() === 'ALL') return; if (!byTrade.has(t)) byTrade.set(t, []); byTrade.get(t).push(a); }));
  const tradeList = [...byTrade].sort((a, b) => a[0].localeCompare(b[0])).map(([t, l]) => [t, l.sort((x, y) => where(x).localeCompare(where(y), undefined, { numeric: true }) || x.name.localeCompare(y.name))]);
  const committed = (a, t) => cmNext.find((c) => isFor(c, a) && (!c.trade || c.trade === t));
  sections.push({ key: 'commit', ...sec(5), blocks: [
    { kind: 'table', widget: 'commit', items: tradeList, cmWeek, due: we, title: `Work in the plan week ${range(ws, we)}`, note: `Tick each task a trade commits to. It is saved on the Weekly plan (week of ${fmt(cmWeek)}), due ${fmt(we, 'wk')}, and comes back here next Wednesday as done or not done.`, heads: ['Trade', 'Tasks (☑ = committed)', 'PM support'], widths: [2.2, 7.4, 2.6],
      rows: tradeList.map(([t, l]) => [t, l.map((a) => `${committed(a, t) ? '☑' : '☐'} ${where(a)}: ${a.name.replace(/^Takt · /, '')}`).join('\n'), '']), empty: 'No scheduled work in the plan week.' },
  ] });

  // 7. Parking lot
  const pk = mi('parking');
  sections.push({ key: 'park', ...sec(6), blocks: [
    { kind: 'table', input: 'parking', title: 'Parking lot', heads: ['Item', 'Trades involved / notes', 'Owner', 'Due'], widths: [5, 3.4, 2, 1.4], rows: [...pk.map((m) => [m.what, m.note || '', m.owner || '', m.day ? fmt(m.day) : '']), ['', '', '', ''], ['', '', '', '']], empty: '' },
    { kind: 'p', text: 'What should change for next week?' },
  ] });

  const kpis = [
    { v: P.pct == null ? '—' : P.pct + '%', l: `PPC, review week (${P.done} of ${P.total})` },
    { v: due.filter((c) => !c.status.startsWith('complete')).length, l: 'Wagons due last week, not logged done', tone: due.some((c) => !c.status.startsWith('complete')) ? 'bad' : '' },
    { v: mrItems.length, l: 'Tasks starting in the next 2 weeks' },
    { v: cOpen.length, l: 'Open constraints', tone: cOpen.some((c) => c.needBy < today) ? 'bad' : '' },
    { v: rb.length, l: 'Open roadblocks', tone: rb.length ? 'bad' : '' },
    { v: planDays.length, l: 'Working days in the plan week', tone: 'mute' },
  ];
  return { D, ws, we, rs, re, mr, sections, kpis, planDays, shut, TP };
}
const sec = (i) => ({ time: AGENDA[i][0], min: AGENDA[i][1], title: AGENDA[i][2], does: AGENDA[i][3], out: AGENDA[i][4] });

// The Word file: the Nov 18 agenda's layout, with every item's talking points filled in.
export function meetingDoc(M, data, day, by, today) {
  const b = [
    { h: 1, text: `${data.project.code} Weekly Trade Meeting Agenda` },
    { p: `${fmt(day, 'shortY')}${by ? ' · Prepared by ' + by : ''}` },
    { p: 'A 60-minute weekly meeting run at the WCHS zone maps for foremen and PMs: 29 minutes go to make-ready and roadblocks, 23 to where each train is, and 8 to commitments.' },
    { panel: `Talking points pulled from the WCHS Field Ops dashboard on ${fmt(today, 'shortY')}. Review week ${range(M.rs, M.re)}; plan week ${range(M.ws, M.we)} (${M.planDays.length} working day${M.planDays.length === 1 ? '' : 's'}${M.shut.length ? ', ' + M.shut.join(', ') : ''}); make-ready window to ${fmt(M.mr, 'shortY')}.` },
    { h: 2, text: 'Agenda (60 min)' },
    { table: { heads: ['Time', 'Min', 'Item', 'What happens at the zone map', 'Output'], widths: [796, 720, 1720, 4326, 1798], rows: AGENDA } },
  ];
  M.sections.forEach((s) => {
    b.push({ h: 2, text: `${s.time} · ${s.title} (${s.min} min)` });
    b.push({ p: [{ t: s.does + '. ', i: true }, { t: 'Output: ' + s.out + '.', i: true, c: '515151' }] });
    s.blocks.forEach((x) => {
      if (x.kind === 'p') { if (x.text) b.push({ p: x.text }); return; }
      if (x.kind === 'numbers') { b.push({ p: [{ t: x.title, b: true }] }, { numbers: x.items }); return; }
      b.push({ h: 3, text: x.title });
      if (x.note) b.push({ p: [{ t: x.note, i: true, c: '515151' }] });
      b.push({ table: { heads: x.heads, widths: x.widths, rows: x.rows.length ? x.rows : [{ span: x.empty || 'None.' }] } });
    });
  });
  b.push(
    { h: 2, text: 'Before the meeting' },
    { bullets: [
      `Print from the dashboard: Takt plan, 6-week lookahead (weeks of ${fmt(M.ws)} to ${fmt(addDays(M.ws, 35), 'shortY')}) and Weekly plan (week of ${fmt(M.ws, 'shortY')}).`,
      'Have the Main Floor and Second Floor zone sheets at the table.',
      'Foremen: update progress on your wagons and list anything stopping your next wagon.',
      'PMs: bring delivery, submittal and inspection status for tasks starting in the next 2 weeks.',
    ] },
    { h: 2, text: 'Ground rules' },
    { bullets: RULES },
  );
  return b;
}

export default function Meeting() {
  const { data, derived, day, setDay, user, can, foreman, api, write, today } = useApp();
  const M = useMemo(() => buildMeeting(data, derived, day, today), [data, derived, day, today]);
  const [adding, setAdding] = useState(null);
  const edit = can('log') && !foreman;
  const items = data.meetingItems || [];
  const close = (m) => write(() => api.updateRecord('meetingItems', m.id, { status: m.status === 'Closed' ? 'Open' : 'Closed', closedOn: m.status === 'Closed' ? null : today }), m.status === 'Closed' ? 'Reopened' : 'Closed');
  const del = (m) => write(() => api.deleteRecord('meetingItems', m.id), 'Deleted');
  const by = user?.name && user.role !== 'Visitor' ? user.name : '';
  const exportDoc = () => downloadDocx(meetingDoc(M, data, M.D, by, today), `${data.project.code}_Weekly-Trade-Meeting_${M.D}`);
  const next = meetingDay(today);
  return (
    <section className="screen">
      <div className="datebar">
        <button type="button" className="btn" onClick={() => setDay(addDays(M.D, -7))} aria-label="Previous meeting">◀</button>
        <input type="date" value={M.D} onChange={(e) => e.target.value && setDay(meetingDay(e.target.value))} aria-label="Meeting date" />
        <button type="button" className="btn" onClick={() => setDay(addDays(M.D, 7))} aria-label="Next meeting">▶</button>
        <button type="button" className="btn" onClick={() => setDay(next)} disabled={M.D === next}>Next meeting</button>
        <strong className="datebar-l">Meeting {fmt(M.D, 'long')} · Review {range(M.rs, M.re)} · Plan {range(M.ws, M.we)}</strong>
      </div>
      <div className="row"><span className="inline">Agenda with talking points:</span><button type="button" className="btn primary small" onClick={exportDoc}>Download Word (.docx)</button></div>
      <p className="note">Trade meetings are on Wednesdays. The review covers the 7 days before the meeting (Wednesday to Tuesday); the plan covers the meeting Wednesday to the next Tuesday; make-ready covers tasks starting in the 2 weeks from the meeting. Tick items off during the meeting and they are saved straight to the Weekly plan, field log, constraints and meeting lists.{M.planDays.length === 0 ? ` The plan week has no working days${M.shut.length ? ' (' + M.shut.join(', ') + ')' : ''}.` : ''}</p>
      <div className="kpis">{M.kpis.map((k) => <Kpi key={k.l} v={k.v} l={k.l} tone={k.tone} />)}</div>
      {M.sections.map((s) => (
        <div className="card" key={s.key}>
          <h2>{s.time} · {s.title} <small className="sub">{s.min} min</small></h2>
          <p className="note">{s.does}. Output: {s.out}.</p>
          {s.blocks.map((x, i) => {
            if (x.kind === 'p') return x.text ? <p key={i}>{x.text}</p> : null;
            if (x.kind === 'numbers') return <div key={i}><h3>{x.title}</h3><ol>{x.items.map((q) => <li key={q}>{q}</li>)}</ol></div>;
            const list = x.input ? items.filter((m) => m.kind === x.input) : null;
            return (
              <div key={i} className="mt-block">
                <div className="card-h"><h3>{x.title}</h3>{x.input && edit && <button type="button" className="btn small" onClick={() => setAdding(x.input)}>Add {KINDS[x.input].label.toLowerCase()}</button>}</div>
                {x.note && <p className="note">{x.note}</p>}
                {x.input ? <ItemList list={list} kind={x.input} edit={edit} onClose={close} onDelete={del} />
                  : x.widget === 'due' ? <DueWagons x={x} edit={edit} />
                  : x.widget === 'cmReview' ? <ReviewCommitments x={x} edit={edit} />
                  : x.widget === 'ready' ? <ReadyTable x={x} edit={edit} D={M.D} />
                  : x.widget === 'commit' ? <CommitPlan x={x} edit={edit} />
                  : x.rows.length ? <div className="tbl-wrap"><table className="tbl"><thead><tr>{x.heads.map((h) => <th key={h}>{h}</th>)}</tr></thead>
                    <tbody>{x.rows.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k} style={{ whiteSpace: 'pre-line' }}>{c}</td>)}</tr>)}</tbody></table></div>
                  : <Empty>{x.empty}</Empty>}
              </div>
            );
          })}
        </div>
      ))}
      {!edit && <p className="note">Owners and supers add safety items, deliveries, inspections, roadblocks and parking-lot items.</p>}
      {adding && <ItemForm kind={adding} onClose={() => setAdding(null)} />}
    </section>
  );
}

function ItemList({ list, kind, edit, onClose, onDelete }) {
  const [all, setAll] = useState(false);
  const shown = list.filter((m) => all || m.status !== 'Closed').sort((a, b) => (a.status === 'Closed') - (b.status === 'Closed') || (a.day || '9').localeCompare(b.day || '9'));
  const closed = list.length - list.filter((m) => m.status !== 'Closed').length;
  return (
    <>
      {shown.length ? (
        <div className="tbl-wrap"><table className="tbl"><thead><tr><th>{KINDS[kind].date.replace(' (optional)', '')}</th><th>Zone</th><th>{KINDS[kind].label}</th><th>{kind === 'roadblock' ? 'Impact on train' : 'Notes'}</th><th>Owner</th><th>Status</th><th /></tr></thead>
          <tbody>{shown.map((m) => (
            <tr key={m.id} className={m.status === 'Closed' ? 'muted' : undefined}><td>{m.day ? fmt(m.day, 'wk') : ''}</td><td>{m.zone ? zoneLabel(m.zone) : ''}</td><td>{m.what}</td><td>{m.note}</td><td>{m.owner}</td>
              <td>{m.status === 'Closed' ? `Closed ${fmt(m.closedOn)}` : 'Open'}</td>
              <td>{edit && <><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><input type="checkbox" style={BOX} aria-label={`Done: ${m.what}`} checked={m.status === 'Closed'} onChange={() => onClose(m)} /> Done</span> <button type="button" className="link" onClick={() => onDelete(m)}>Delete</button></>}</td></tr>))}</tbody></table></div>
      ) : <Empty>None open.</Empty>}
      {closed > 0 && <button type="button" className="link" onClick={() => setAll(!all)}>{all ? 'Hide closed' : `Show ${closed} closed`}</button>}
    </>
  );
}

function ItemForm({ kind, onClose }) {
  const { api, write, user, day } = useApp();
  const K = KINDS[kind];
  const needDate = kind === 'delivery' || kind === 'inspection';
  const [f, setF] = useState({ day: needDate ? day : '', zone: '', what: '', owner: '', note: '' });
  const [msg, setMsg] = useState('');
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e?.target ? e.target.value : e }));
  const save = async () => {
    if (!f.what.trim()) return setMsg('Describe the ' + K.label.toLowerCase() + '.');
    if (needDate && !f.day) return setMsg('Set the date.');
    if (kind === 'roadblock' && (!f.owner.trim() || !f.day)) return setMsg('A roadblock needs an owner and a solve-by date.');
    const ok = await write(() => api.saveRecord('meetingItems', { kind, day: f.day || null, zone: f.zone, what: f.what.trim(), owner: f.owner.trim(), note: f.note.trim(), status: 'Open', closedOn: null, by: user.id, at: new Date().toISOString() }), K.label + ' added');
    if (ok) onClose();
  };
  return (
    <Drawer title={'Add ' + K.label.toLowerCase()} onClose={onClose}>
      <div className="form">
        <Field label={K.date}><input type="date" value={f.day} onChange={set('day')} /></Field>
        <Field label="Zone or area (optional)"><ZoneSelect optional value={f.zone} onChange={set('zone')} /></Field>
        <Field label={K.label} wide><input value={f.what} maxLength={300} onChange={set('what')} /></Field>
        <Field label="Owner (person or company)"><input value={f.owner} maxLength={80} onChange={set('owner')} /></Field>
        <Field label={kind === 'roadblock' ? 'Impact on train' : 'Notes'} wide><input value={f.note} maxLength={300} onChange={set('note')} /></Field>
        <div className="form-a wide"><button type="button" className="btn primary" onClick={save}>Add</button><span className="msg bad">{msg}</span></div>
      </div>
    </Drawer>
  );
}

// ---- Check-offs at the meeting ----
// Only the box itself toggles (no clickable label text), the box is large enough to hit on a tablet, and it shows the
// new state at once while the save runs (the list reloads from the database after each save).
const BOX = { width: 20, height: 20, margin: 0, cursor: 'pointer', accentColor: 'var(--green)', verticalAlign: 'middle' };
function usePending() {
  const [pend, setPend] = useState({});
  const run = (key, val, save) => { setPend((p) => ({ ...p, [key]: val })); return Promise.resolve(save()).finally(() => setPend((p) => { const n = { ...p }; delete n[key]; return n; })); };
  const val = (key, actual) => (key in pend ? pend[key] : actual);
  return [val, run];
}
const Tbl = ({ heads, children }) => <div className="tbl-wrap"><table className="tbl"><thead><tr>{heads.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>;

// Last week's wagons: Done saves a Completed entry in the field log for that wagon-zone; Not done saves a
// Partial / behind entry with the reason (which also counts as half a lost day on the takt plan).
function DueWagons({ x, edit }) {
  const { data, api, write, user } = useApp();
  const [why, setWhy] = useState({});
  const D = x.D;
  const save = (c, done) => {
    const r = why[c.key] || '';
    if (!done && !r) return write(async () => { throw new Error('pick a reason for the miss first'); });
    return write(() => api.saveRecord('actuals', { day: D, zone: c.zone, activityUid: null, wagon: c.wagon, activityName: 'Takt · ' + c.wname, trade: c.trade || '', status: done ? 'Completed' : 'Partial / behind', notes: `${MTG}${fmt(D, 'shortY')}: ${done ? 'done' : r}`, by: user.id, at: new Date().toISOString() }), `W${c.i + 1} in ${c.zone}: ${done ? 'done' : 'not done'}`);
  };
  if (!x.items.length) return <Empty>{x.empty}</Empty>;
  return (
    <Tbl heads={['Train', 'Zone', 'Wagon', 'Trade', 'Forecast finish', 'Status', 'At the meeting']}>
      {x.items.map((c, j) => {
        const m = meetingLog(data, c, D);
        return (
          <tr key={c.key}><td>{c.trainName}</td><td>{c.zone}</td><td>W{c.i + 1} {c.wname}</td><td>{c.trade}</td><td>{fmt(c.ff)}</td><td style={{ whiteSpace: 'pre-line' }}>{x.rows[j][5]}</td>
            <td>{m ? <>{m.status === 'Completed' ? '✓ Done' : '✗ Not done'}{edit && <> <button type="button" className="link" onClick={() => write(() => api.deleteRecord('actuals', m.id), 'Undone')}>Undo</button></>}</>
              : edit ? <div className="row" style={{ gap: 4 }}><button type="button" className="btn small okb" onClick={() => save(c, true)}>Done</button>
                <select value={why[c.key] || ''} onChange={(e) => setWhy({ ...why, [c.key]: e.target.value })} aria-label="Reason for a miss"><option value="">Reason if missed…</option>{REASONS.map((r) => <option key={r}>{r}</option>)}</select>
                <button type="button" className="btn small warnb" onClick={() => save(c, false)}>Not done</button></div> : ''}</td></tr>
        );
      })}
    </Tbl>
  );
}

// Last week's commitments: close each one out as Complete or Not complete (with a reason), as on the Weekly plan.
function ReviewCommitments({ x, edit }) {
  const { api, write, user } = useApp();
  const upd = (c, patch) => write(() => api.updateRecord('commitments', c.id, { ...patch, updatedBy: user.id, updatedAt: new Date().toISOString() }), 'Commitment updated');
  if (!x.items.length) return <Empty>{x.empty}</Empty>;
  return (
    <Tbl heads={['Zone', 'Commitment', 'Trade', 'Status', 'Reason if missed']}>
      {x.items.map((c) => (
        <tr key={c.id}><td>{zoneLabel(c.zone)}</td><td>{c.what}</td><td>{c.trade}</td>
          <td>{edit ? <select value={c.status} onChange={(e) => upd(c, { status: e.target.value, reason: e.target.value === 'Not complete' ? c.reason : '' })}>{['Open', 'Complete', 'Not complete'].map((v) => <option key={v}>{v}</option>)}</select> : c.status}</td>
          <td>{c.status === 'Not complete' && (edit ? <select value={c.reason || ''} onChange={(e) => upd(c, { reason: e.target.value })}><option value="">Pick a reason…</option>{REASONS.map((r) => <option key={r}>{r}</option>)}</select> : c.reason)}</td></tr>
      ))}
    </Tbl>
  );
}

// Make-ready: tick labour, materials, equipment, tools and permissions per task. "Raise constraint" logs what is
// missing on the 6-week lookahead's constraints log, tied to the task.
function ReadyTable({ x, edit, D }) {
  const { data, api, write } = useApp();
  const [raise, setRaise] = useState(null);
  const [val, run] = usePending();
  const ready = data.readyChecks || {};
  if (!x.items.length) return <Empty>{x.empty}</Empty>;
  return (
    <>
      <Tbl heads={['Start', 'Zone', 'Task', 'Trade', 'Crew', 'Open constraints', 'Ready?', '']}>
        {x.items.map((a, j) => {
          const k = readyKey(a); const rc = ready[k] || {};
          const missing = READY.filter(([id]) => !rc[id]);
          return (
            <tr key={k}>{x.rows[j].slice(0, 6).map((c, i) => <td key={i} style={{ whiteSpace: 'pre-line' }}>{c}</td>)}
              <td style={{ whiteSpace: 'nowrap' }}><div style={{ display: 'flex', gap: 10 }}>{READY.map(([id, l, name]) => {
                const on = val(k + '|' + id, !!rc[id]);
                return <span key={id} title={name} style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: 2, fontSize: 12, lineHeight: 1 }}><span aria-hidden="true">{l}</span>
                  <input type="checkbox" style={BOX} aria-label={`${name} confirmed for ${a.name}`} disabled={!edit} checked={on} onChange={() => run(k + '|' + id, !on, () => write(() => api.saveReady(k, id, !on), `${name} ${!on ? 'confirmed' : 'unticked'}`))} /></span>;
              })}</div></td>
              <td>{edit && missing.length > 0 && <button type="button" className="link" onClick={() => setRaise({ a, type: missing[0][3], what: missing.map((m) => m[2]).join(', ') + ' not confirmed' })}>Raise constraint</button>}{missing.length === 0 && <span className="ok">Ready</span>}</td></tr>
          );
        })}
      </Tbl>
      {raise && <RaiseConstraint {...raise} D={D} onClose={() => setRaise(null)} />}
    </>
  );
}

function RaiseConstraint({ a, type, what, D, onClose }) {
  const { api, write, user } = useApp();
  const [f, setF] = useState({ type, what, who: '', need: a.start > D ? addDays(a.start, -1) : D, trade: (a.trade || '').split(', ')[0] || '' });
  const [msg, setMsg] = useState('');
  const set = (k) => (e) => setF((v) => ({ ...v, [k]: e.target.value }));
  const save = async () => {
    if (!f.what.trim() || !f.need) return setMsg('Describe the constraint and set a need-by date.');
    const ok = await write(() => api.saveRecord('constraints', { zone: zoneKeyOf(a), ...linkOf(a), activityStart: a.start, type: f.type, trade: f.trade.trim(), what: f.what.trim(), responsible: f.who.trim(), needBy: f.need, status: 'Open', clearedOn: '', by: user.id, at: new Date().toISOString() }), 'Constraint added');
    if (ok) onClose();
  };
  return (
    <Drawer title={'Raise constraint · ' + a.name.replace(/^Takt · /, '')} onClose={onClose}>
      <div className="form">
        <p className="note wide">{where(a)} · starts {fmt(a.start, 'shortY')}. Saved to the constraints log on the 6-week lookahead.</p>
        <Field label="Type"><select value={f.type} onChange={set('type')}>{CTYPES.map((t) => <option key={t}>{t}</option>)}</select></Field>
        <Field label="Trade"><input value={f.trade} maxLength={80} onChange={set('trade')} /></Field>
        <Field label="Responsible (person or company)"><input value={f.who} maxLength={80} onChange={set('who')} /></Field>
        <Field label="Need by"><input type="date" value={f.need} onChange={set('need')} /></Field>
        <Field label="Constraint" wide><input value={f.what} maxLength={300} onChange={set('what')} /></Field>
        <div className="form-a wide"><button type="button" className="btn primary" onClick={save}>Add constraint</button><span className="msg bad">{msg}</span></div>
      </div>
    </Drawer>
  );
}

// This week's commitments: tick a task and it becomes a Weekly plan commitment for that trade; untick removes it
// (only while it is still Open).
function CommitPlan({ x, edit }) {
  const { data, api, write, user } = useApp();
  const [val, run] = usePending();
  const mine = (a, t) => data.commitments.find((c) => c.week === x.cmWeek && isFor(c, a) && (!c.trade || c.trade === t));
  const toggle = (a, t) => {
    const c = mine(a, t);
    if (c) {
      if (c.status !== 'Open') return write(async () => { throw new Error(`already closed as ${c.status}; change it on the Weekly plan`); });
      return write(() => api.deleteRecord('commitments', c.id), 'Commitment removed');
    }
    return write(() => api.saveRecord('commitments', { week: x.cmWeek, zone: zoneKeyOf(a), ...linkOf(a), what: a.name.replace(/^Takt · /, ''), trade: t, committedBy: '', due: x.due, status: 'Open', reason: '', by: user.id, at: new Date().toISOString() }), `${t}: committed`);
  };
  if (!x.items.length) return <Empty>{x.empty}</Empty>;
  return x.items.map(([t, l]) => {
    const n = l.filter((a) => mine(a, t)).length;
    return (
      <details key={t} className="bucket" open={n > 0}><summary>{t} <span>· {l.length} task{l.length === 1 ? '' : 's'} · {n} committed</span></summary>
        <ul className="plain" style={{ listStyle: 'none', paddingLeft: 4, margin: '4px 0' }}>{l.map((a) => {
          const c = mine(a, t);
          const key = t + '|' + a.uid; const on = val(key, !!c);
          return <li key={a.uid} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 0' }}><input type="checkbox" style={BOX} aria-label={`${t} commits to ${a.name}`} disabled={!edit} checked={on} onChange={() => run(key, !on, () => toggle(a, t))} />
            <span><b>{where(a)}</b> · {a.name.replace(/^Takt · /, '')} <small className="sub" style={{ display: 'inline' }}>{fmt(a.start)}–{fmt(a.finish)}{c && c.status !== 'Open' ? ' · ' + c.status : ''}</small></span></li>;
        })}</ul></details>
    );
  });
}
