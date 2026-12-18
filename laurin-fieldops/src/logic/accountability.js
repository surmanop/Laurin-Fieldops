// Trade accountability: reliability to date, planned vs actual, and missing field logs.
// Everything here is built from what is already in the app (field log, commitments, pushes, extension requests,
// manpower, the imported schedule and the takt plan). Nothing is estimated: where a number can't be worked out
// from the data, the cell says why instead.
import { addDays, fmt } from './dates.js';
import { makeWorkdays, isExtension } from './forecast.js';
import { activeOn, isZoneCat, ppc } from './schedule.js';

export const NO_TRADE = 'Takt wagon with no trade set';
const WORKED = new Set(['Worked as planned', 'Partial / behind', 'Completed']);
export const tradesOf = (s) => String(s || '').split(', ').map((t) => t.trim()).filter((t) => t && t.toUpperCase() !== 'ALL');
export const hasTrade = (s, t) => tradesOf(s).includes(t);
const keyOfItem = (a) => (a.category === 'takt' ? 'tk:' + a.wagon + '|' + a.zones[0] : String(a.uid));
const keyOfEntry = (e) => (e.wagon ? 'tk:' + e.wagon + '|' + e.zone : e.activityUid != null ? String(e.activityUid) : null);
const avg = (l) => (l.length ? Math.round((10 * l.reduce((s, x) => s + x, 0)) / l.length) / 10 : null);
const signed = (n) => (n == null ? '' : n > 0 ? `+${n}` : String(n));
export const wd = (n) => (n == null ? '' : `${signed(n)} working day${Math.abs(n) === 1 ? '' : 's'}`);

// Shared context: workdays, schedule tasks with baselines, and the field log per task.
export function context(data, derived) {
  const W = makeWorkdays(data.calendar, '2024-01-01', '2029-12-31');
  const cell = new Map((derived.TP?.cells || []).map((c) => [c.key, c]));
  const fcBy = new Map(derived.FC.rows.map((a) => [String(a.uid), a]));
  const tasks = derived.items.filter((a) => a.category !== 'summary' && !a.milestone).map((a) => {
    const key = keyOfItem(a);
    const c = a.category === 'takt' ? cell.get(key.slice(3)) : null;
    const f = c ? null : fcBy.get(key);
    return { a, key, name: a.category === 'takt' ? `${a.name.replace('Takt · ', '')} (takt)` : a.name, trade: a.trade || '', zones: a.zones || [],
      baseStart: c ? c.ps : f?.baseStart || a.start, baseFinish: c ? c.pf : f?.baseFinish || a.finish, start: a.start, finish: a.finish, pct: +a.pct || 0 };
  });
  const byKey = new Map(tasks.map((t) => [t.key, t]));
  const logs = new Map();
  data.actuals.forEach((e) => { const k = keyOfEntry(e); if (k) logs.set(k, [...(logs.get(k) || []), e]); });
  // Days each entry covers: its own day, plus following working days for a multi-day entry (same rule as the Day screen).
  const covers = (e) => { const n = Math.max(1, Math.ceil(+e.durationDays || 1)); const i = W.idx(e.day); return Array.from({ length: n }, (_, k) => W.at(i + k)); };
  const loggedOn = new Map(); // key -> Set(day)
  data.actuals.forEach((e) => { const k = keyOfEntry(e); if (!k) return; const s = loggedOn.get(k) || new Set(); covers(e).forEach((d) => s.add(d)); loggedOn.set(k, s); });
  const foremen = (t) => data.users.filter((u) => u.role === 'Foreman' && (u.trades || []).includes(t)).map((u) => u.name);
  const where = (t) => (t.zones.length ? t.zones.join(', ') : t.a.area || t.a.bucket || 'Site');
  return { W, tasks, byKey, logs, loggedOn, foremen, where };
}

// ---- Planned vs actual (one task) ----
// Actual start = first day logged Worked / Partial / Completed. Actual finish = first day logged Completed.
// If the imported schedule already showed progress, the real start was before field logging began and isn't known.
export function variance(ctx, t, asOf) {
  const { W } = ctx;
  const l = (ctx.logs.get(t.key) || []).slice().sort((x, y) => x.day.localeCompare(y.day));
  const worked = l.filter((e) => WORKED.has(e.status) && e.day <= asOf);
  const done = l.find((e) => e.status === 'Completed' && e.day <= asOf);
  const aStart = worked[0]?.day || null, aFinish = done?.day || null;
  const startUnknown = t.pct > 0 && t.a.category !== 'takt';
  const startVar = aStart && !startUnknown ? W.idx(aStart) - W.idx(t.baseStart) : null;
  const finishVar = aFinish ? W.idx(aFinish) - W.idx(t.baseFinish) : null;
  const pDur = W.idx(t.baseFinish) - W.idx(t.baseStart) + 1;
  const aDur = aStart && aFinish && !startUnknown ? W.idx(aFinish) - W.idx(aStart) + 1 : null;
  const schedDone = !aFinish && t.pct >= 100; // complete in the imported schedule, never logged Completed
  const status = aFinish ? 'Completed' : schedDone ? 'Complete (per schedule)' : aStart || startUnknown ? 'In progress' : 'Not started';
  const lateNotStarted = status === 'Not started' && t.baseStart < asOf ? W.idx(asOf) - W.idx(t.baseStart) : null;
  const overNotDone = !aFinish && !schedDone && t.baseFinish < asOf ? W.idx(asOf) - W.idx(t.baseFinish) : null;
  return { aStart, aFinish, startUnknown, startVar, finishVar, pDur, aDur, status, lateNotStarted, overNotDone, entries: l.length };
}
export const PVA_HEADS = ['Zone', 'Task', 'Trade', 'Status', 'Baseline start', 'Actual start', 'Start variance', 'Baseline finish', 'Actual finish', 'Finish variance', 'Planned duration', 'Actual duration'];
export function pvaRow(ctx, t, v) {
  const sv = v.startUnknown ? `Started before field logging (schedule showed ${t.pct}%)` : v.startVar != null ? wd(v.startVar) : v.lateNotStarted ? `Not started, ${v.lateNotStarted} working day${v.lateNotStarted === 1 ? '' : 's'} late` : '';
  const fv = v.finishVar != null ? (v.finishVar < 0 ? `${-v.finishVar} working day${v.finishVar === -1 ? '' : 's'} early` : wd(v.finishVar)) : v.overNotDone ? `Not complete, ${v.overNotDone} working day${v.overNotDone === 1 ? '' : 's'} past baseline` : '';
  return [ctx.where(t), t.name, t.trade, v.status, fmt(t.baseStart, 'shortY'), v.aStart ? fmt(v.aStart, 'shortY') : '', sv, fmt(t.baseFinish, 'shortY'), v.aFinish ? fmt(v.aFinish, 'shortY') : '', fv, `${v.pDur} d`, v.aDur != null ? `${v.aDur} d` : ''];
}
// Tasks for a week: actually started or completed that week, or due to start (baseline) in that week or the 3 before
// and still not started. Ordered by trade, then baseline start.
export function pvaForWeek(ctx, week, asOf, trade) {
  const end = addDays(week, 6), from = addDays(week, -21);
  const out = [];
  ctx.tasks.forEach((t) => {
    if (trade && !hasTrade(t.trade, trade)) return;
    if (!trade && t.a.category !== 'takt' && !tradesOf(t.trade).length) return; // not assigned to any trade
    const v = variance(ctx, t, asOf);
    const inW = (d) => d && d >= week && d <= end;
    if (inW(v.aStart) || inW(v.aFinish) || (v.status === 'Not started' && t.baseStart >= from && t.baseStart <= end && t.baseStart < asOf && t.pct < 100)) out.push({ t, v });
  });
  return out.sort((x, y) => x.t.trade.localeCompare(y.t.trade) || x.t.baseStart.localeCompare(y.t.baseStart));
}

// ---- Missing field logs ----
// Zone-specific and takt tasks the schedule has running on a working day, with no field log entry for that task
// covering that day ("Not worked" counts as logged: it was reported). Days after today aren't checked.
export function missingLogs(ctx, data, derived, days, trade) {
  const scheduled = derived.items.filter((a) => isZoneCat(a) && !a.milestone && (+a.pct || 0) < 100 && (a.category === 'takt' || tradesOf(a.trade).length));
  const perDay = days.map((d) => {
    const on = activeOn(scheduled, d, data.calendar).filter((a) => !trade || hasTrade(a.trade, trade));
    const miss = on.filter((a) => !(ctx.loggedOn.get(keyOfItem(a)) || new Set()).has(d));
    return { d, on, miss };
  });
  return perDay;
}
export function missingSummary(ctx, data, perDay, trade) {
  const trades = new Map(); // trade -> { byDay: Map(d -> [on, miss]), tasks: Map(key -> {t, days, missDays}) }
  perDay.forEach(({ d, on, miss }) => {
    const missKeys = new Set(miss.map(keyOfItem));
    on.forEach((a) => {
      const ts = tradesOf(a.trade).length ? tradesOf(a.trade) : [NO_TRADE]; // takt wagons can carry several trades
      ts.filter((t) => !trade || t === trade).forEach((t) => {
        if (!trades.has(t)) trades.set(t, { byDay: new Map(), tasks: new Map() });
        const T = trades.get(t); const c = T.byDay.get(d) || [0, 0]; c[0]++; const m = missKeys.has(keyOfItem(a)); if (m) c[1]++; T.byDay.set(d, c);
        const k = keyOfItem(a); const x = T.tasks.get(k) || { a, days: 0, miss: 0 }; x.days++; if (m) x.miss++; T.tasks.set(k, x);
      });
    });
  });
  const mpDays = (t) => new Set((data.manpower || []).filter((m) => m.trade === t && +m.headcount > 0).map((m) => m.day));
  return [...trades].sort((a, b) => a[0].localeCompare(b[0])).map(([t, T]) => {
    const on = [...T.byDay.values()].reduce((s, c) => s + c[0], 0), miss = [...T.byDay.values()].reduce((s, c) => s + c[1], 0);
    const md = mpDays(t); const noMp = perDay.filter(({ d }) => T.byDay.has(d) && !md.has(d)).length;
    return { trade: t, byDay: T.byDay, on, miss, pct: on ? Math.round((100 * (on - miss)) / on) : null, noMp, foremen: ctx.foremen(t),
      neverLogged: [...T.tasks.values()].filter((x) => x.miss === x.days) };
  });
}

// ---- Trade reliability, project to date (up to the end of the week shown) ----
export function reliability(ctx, data, derived, week, asOf, trade) {
  const end = addDays(week, 6);
  const weeks = Array.from({ length: 8 }, (_, i) => addDays(week, -7 * (7 - i)));
  const all = new Set();
  data.commitments.forEach((c) => c.trade && all.add(c.trade));
  data.actuals.forEach((e) => e.trade && all.add(e.trade));
  ctx.tasks.forEach((t) => tradesOf(t.trade).forEach((x) => all.add(x)));
  (data.extRequests || []).forEach((x) => tradesOf(x.trade).forEach((y) => all.add(y)));
  const itemTrade = (target) => ctx.byKey.get(String(target))?.trade || '';
  const list = (trade ? [trade] : [...all].sort((a, b) => a.localeCompare(b))).map((t) => {
    const cm = data.commitments.filter((c) => c.trade === t && c.week <= week);
    const P = ppc(cm), P4 = ppc(cm.filter((c) => c.week > addDays(week, -28)));
    const trend = weeks.map((w) => ppc(cm.filter((c) => c.week === w))).map((p) => (p.pct == null ? '–' : p.pct)).join(' · ');
    const misses = cm.filter((c) => c.status === 'Not complete');
    const rc = new Map(); misses.forEach((c) => rc.set(c.reason || 'Not given', (rc.get(c.reason || 'Not given') || 0) + 1));
    const top = [...rc].sort((a, b) => b[1] - a[1])[0];
    const ents = data.actuals.filter((e) => e.trade === t && e.day <= end);
    const pushes = (data.adjustments || []).filter((x) => !isExtension(x) && hasTrade(itemTrade(x.target), t) && (x.delayFrom || (x.at || '').slice(0, 10)) <= end);
    const ext = (data.extRequests || []).filter((x) => hasTrade(x.trade, t) && (x.requestedAt || '').slice(0, 10) <= end);
    const appr = ext.filter((x) => x.status === 'Approved');
    const mine = ctx.tasks.filter((x) => hasTrade(x.trade, t)).map((x) => variance(ctx, x, asOf));
    const sv = mine.filter((v) => v.startVar != null).map((v) => v.startVar), fv = mine.filter((v) => v.finishVar != null).map((v) => v.finishVar);
    return { trade: t, commitments: cm.length, kept: P.done, ppc: P, ppc4: P4, trend, topReason: top ? `${top[0]} (${top[1]})` : '', misses: misses.length,
      entries: ents.length, notWorked: ents.filter((e) => e.status === 'Not worked').length, partial: ents.filter((e) => e.status === 'Partial / behind').length,
      pushes: pushes.length, pushDays: pushes.reduce((s, x) => s + (+x.days || 0), 0), extAsked: ext.length, extApproved: appr.length, extDays: appr.reduce((s, x) => s + (+x.days || 0), 0),
      started: sv.length, lateStarts: sv.filter((x) => x > 0).length, avgStart: avg(sv), finished: fv.length, lateFinishes: fv.filter((x) => x > 0).length, earlyFinishes: fv.filter((x) => x < 0).length, avgFinish: avg(fv),
      notStartedLate: mine.filter((v) => v.lateNotStarted > 0).length };
  });
  return list.filter((r) => r.commitments || r.entries || r.pushes || r.extAsked || r.started || r.finished || r.notStartedLate || trade);
}
export const pctTxt = (p) => (p.pct == null ? '—' : `${p.pct}% (${p.done} of ${p.total})`);
export const REL_HEADS = ['Trade', 'Commitments', 'Kept', 'PPC to date', 'PPC last 4 weeks', 'PPC trend, 8 weeks', 'Most common miss reason', 'Field log entries', 'Not worked', 'Partial / behind',
  'Pushes on their tasks', 'Extensions asked / approved', 'Tasks started (logged)', 'Late starts', 'Avg start variance', 'Tasks completed (logged)', 'Completed ahead of schedule', 'Late finishes', 'Avg finish variance', 'Not started, past baseline start'];
export const relRow = (r) => [r.trade, r.commitments, r.kept, pctTxt(r.ppc), pctTxt(r.ppc4), r.trend, r.topReason || (r.misses ? 'Not given' : ''), r.entries, r.notWorked, r.partial,
  r.pushes ? `${r.pushes} (${r.pushDays} working days)` : 0, r.extAsked ? `${r.extAsked} / ${r.extApproved}${r.extDays ? ` (+${r.extDays} d)` : ''}` : 0,
  r.started, r.lateStarts, r.avgStart == null ? '' : wd(r.avgStart), r.finished, r.earlyFinishes, r.lateFinishes, r.avgFinish == null ? '' : wd(r.avgFinish), r.notStartedLate];
