import React, { useMemo, useState } from 'react';
import { useApp } from '../store.jsx';
import { Drawer, Empty, Field, Kpi } from '../ui/parts.jsx';
import { ZoneSelect, zoneLabel } from '../ui/forms.jsx';
import { ppc } from '../logic/schedule.js';
import { addDays, fmt, isWorking, localToday, mondayOf, parse, shutdownOn } from '../logic/dates.js';
import { downloadDocx } from '../logic/docx.js';

// Weekly trade meeting: the agenda Peter runs at the zone maps (WCHS Weekly Trade Meeting Agenda, Nov 18, 2026),
// with each item's talking points pulled from the dashboard. The same content downloads as a Word file.
// Weeks: the plan week starts the Monday on or after the meeting day; the review week is the 7 days before it.
// Safety, deliveries, inspections, roadblocks and parking-lot items are entered here (meeting_items, 018_meeting_items.sql).

export const KINDS = {
  safety: { label: 'Safety item', plural: 'Safety items', date: 'Date (optional)' },
  delivery: { label: 'Delivery', plural: 'Deliveries', date: 'Delivery date' },
  inspection: { label: 'Inspection', plural: 'Inspections', date: 'Inspection date' },
  roadblock: { label: 'Roadblock', plural: 'Roadblocks', date: 'Solve by' },
  parking: { label: 'Parking-lot item', plural: 'Parking lot', date: 'Due (optional)' },
};
const CHECK = '☐L ☐M ☐E ☐T ☐P';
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

export function meetingWeeks(day) {
  const ws = parse(day).getUTCDay() === 1 ? day : addDays(mondayOf(day), 7);
  return { ws, we: addDays(ws, 6), rs: addDays(ws, -7), re: addDays(ws, -1), mr: addDays(ws, 13) };
}

// Everything the meeting needs, as sections of blocks. The screen and the Word file render the same blocks.
export function buildMeeting(data, derived, day, today) {
  const { ws, we, rs, re, mr } = meetingWeeks(day);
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
  const cm = data.commitments.filter((c) => c.week === rs); const P = ppc(cm);
  const ents = data.actuals.filter((e) => inR(e.day, rs, re));
  const lost = ents.filter((e) => e.status === 'Not worked' || e.status === 'Partial / behind').sort((a, b) => a.day.localeCompare(b.day) || String(a.zone).localeCompare(String(b.zone)));
  const due = TP ? TP.cells.filter((c) => inR(c.ff, rs, re)).sort((a, b) => a.trainName.localeCompare(b.trainName) || a.ff.localeCompare(b.ff) || a.i - b.i) : [];
  const doneTxt = (c) => (c.status === 'complete' ? 'Done (logged)' : c.status === 'complete-s' ? 'Done per schedule' : 'Not logged done');
  sections.push({ key: 'last', ...sec(1), blocks: [
    { kind: 'p', text: `Review week ${range(rs, re)} (${reviewDays.length} working day${reviewDays.length === 1 ? '' : 's'}). PPC ${P.pct == null ? 'not tracked this week (no commitments entered on the Weekly plan screen)' : `${P.pct}% (${P.done} of ${P.total} commitments complete)`}. Field log: ${ents.length} entr${ents.length === 1 ? 'y' : 'ies'}, ${ents.filter((e) => e.status === 'Completed').length} Completed, ${lost.length} Not worked or Partial.` },
    { kind: 'table', title: 'Takt wagons due to leave a zone in the review week', note: 'Forecast finish in the review week. Ask each foreman: done or not done, and the reason for a miss.', heads: ['Train', 'Zone', 'Wagon', 'Trade', 'Forecast finish', 'Status', 'Reason if missed'], widths: [2.2, 1.4, 2.6, 2, 1.4, 1.6, 2.4], rows: due.map((c) => [c.trainName, c.zone, `W${c.i + 1} ${c.wname}`, c.trade, fmt(c.ff), doneTxt(c) + (c.slip > 0 ? `\n+${c.slip}d behind plan` : ''), '']), empty: 'No takt wagon was due to leave a zone this week.' },
    { kind: 'table', title: 'Weekly plan commitments', heads: ['Zone', 'Commitment', 'Trade', 'Status', 'Reason'], widths: [1.6, 5, 2.2, 1.6, 2.6], rows: cm.map((c) => [zoneLabel(c.zone), c.what, c.trade || '', c.status, c.reason || '']), empty: 'No commitments were entered for the review week.' },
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
    { kind: 'table', title: `Tasks starting ${range(ws, mr)} (${mrItems.length})`, note: 'Crew is the planned crew size (Miro pull plan, editable on By trade). Ready?: tick L labour, M materials, E equipment, T tools, P permissions as each is confirmed.', heads: ['Start', 'Zone', 'Task', 'Trade', 'Crew', 'Open constraints', 'Ready?'], widths: [1.1, 1.5, 3.4, 2.1, 0.9, 2.6, 1.9],
      rows: mrItems.map((a) => [fmt(a.start), where(a), a.name.replace(/^Takt · /, ''), a.trade || '', data.crews?.[a.uid]?.crew ?? '', consFor(a).map((c) => `${c.what} (${c.responsible || 'no owner'}, ${fmt(c.needBy)})`).join('\n'), CHECK]), empty: 'Nothing starts in the next 2 weeks.' },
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

  // 6. Commitments for the week
  const byTrade = new Map();
  items.filter((a) => a.start <= we && a.finish >= ws && a.pct < 100 && !a.milestone && a.trade && planDays.some((d) => a.start <= d && a.finish >= d)).forEach((a) => a.trade.split(', ').forEach((t) => {
    if (!byTrade.has(t)) byTrade.set(t, new Set()); byTrade.get(t).add(a.category === 'takt' ? `${a.zones[0]} ${a.name.replace(/^Takt · /, '')}` : where(a));
  }));
  const cmNext = data.commitments.filter((c) => c.week === ws);
  sections.push({ key: 'commit', ...sec(5), blocks: [
    { kind: 'table', title: `Trades with work in the plan week ${range(ws, we)}`, note: 'Record each verbal commitment on the Weekly plan screen after the meeting so PPC can be checked next week.', heads: ['Trade', 'Zones / wagons this week', 'Commitment', 'PM support'], widths: [2.2, 4, 3.6, 2.4], rows: [...byTrade].sort((a, b) => a[0].localeCompare(b[0])).map(([t, s]) => [t, [...s].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).join('\n'), '', '']), empty: 'No scheduled work in the plan week.' },
    ...(cmNext.length ? [{ kind: 'table', title: 'Commitments already entered for the plan week', heads: ['Zone', 'Commitment', 'Trade', 'By'], widths: [1.6, 6, 2.4, 2.2], rows: cmNext.map((c) => [zoneLabel(c.zone), c.what, c.trade || '', c.committedBy || '']), empty: '' }] : []),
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
  return { ws, we, rs, re, mr, sections, kpis, planDays, shut, TP };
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
  const exportDoc = () => downloadDocx(meetingDoc(M, data, day, by, today), `${data.project.code}_Weekly-Trade-Meeting_${day}`);
  return (
    <section className="screen">
      <div className="datebar">
        <label className="inline">Meeting date <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} /></label>
        <button type="button" className="btn" onClick={() => setDay(localToday())} disabled={day === today}>Today</button>
        <strong className="datebar-l">Review {range(M.rs, M.re)} · Plan {range(M.ws, M.we)}</strong>
      </div>
      <div className="row"><span className="inline">Agenda with talking points:</span><button type="button" className="btn primary small" onClick={exportDoc}>Download Word (.docx)</button></div>
      <p className="note">The plan week starts the Monday on or after the meeting date; the review week is the week before it. Make-ready covers tasks starting in the plan week and the week after. {M.planDays.length === 0 ? `The plan week has no working days${M.shut.length ? ' (' + M.shut.join(', ') + ')' : ''}: pick a later meeting date if you meant the week after.` : ''}</p>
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
              <td>{edit && <><button type="button" className="link" onClick={() => onClose(m)}>{m.status === 'Closed' ? 'Reopen' : 'Close'}</button> <button type="button" className="link" onClick={() => onDelete(m)}>Delete</button></>}</td></tr>))}</tbody></table></div>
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
