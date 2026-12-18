import { addDays, mondayOf, isWorking } from './dates.js';

export const wagonColor = (i, n) => `hsl(${Math.round((i * 360) / Math.max(1, n) + 150) % 360}, 58%, 42%)`;
const norm = (x) => String(x || '').toLowerCase().replace(/\s+/g, ' ').trim();

// Lost working days per wagon-zone, from the field log and missed WWP commitments.
//   Not worked = 1 day, Partial / behind = 0.5 day,
//   a missed commitment = 1 day unless actuals were already logged for that wagon-zone that week,
//   plus any days the owner pushes the wagon-zone by with "Not happening".
export function lostDays(actuals, commitments, adjustments = []) {
  const lost = new Map(); const add = (k, v) => lost.set(k, (lost.get(k) || 0) + v);
  adjustments.filter((x) => typeof x.target === 'string' && x.target.startsWith('tk:')).forEach((x) => add(x.target.slice(3), +x.days || 0));
  const logged = new Set();
  actuals.filter((e) => e.wagon).forEach((e) => {
    const k = e.wagon + '|' + e.zone;
    if (e.status === 'Not worked') add(k, 1); else if (e.status === 'Partial / behind') add(k, 0.5);
    logged.add(k + '|' + mondayOf(e.day));
  });
  commitments.filter((c) => c.wagon && c.status === 'Not complete').forEach((c) => { const k = c.wagon + '|' + c.zone; if (!logged.has(k + '|' + c.week)) add(k, 1); });
  return lost;
}

// A takt plan can run several trains (e.g. classrooms, corridors, washrooms), each with its own zones, start and wagons.
// Plans saved before trains existed are one train made from the plan's start, train order and wagons.
export function trainsOf(takt) {
  if (!takt) return [];
  const withSlots = (t) => {
    // Stacked wagons: one trade each, sharing a takt slot (same zone, same takt period). slots = [[wagonId, ...], ...]
    // in train order; plans saved without slots have one wagon per slot.
    const slots = (t.slots?.length ? t.slots : t.wagons.map((w) => [w.id])).map((ids) => ids.filter((id) => t.wagons.some((w) => w.id === id))).filter((ids) => ids.length);
    t.wagons.forEach((w) => { if (!slots.some((ids) => ids.includes(w.id))) slots.push([w.id]); });
    const slotOf = new Map(); slots.forEach((ids, k) => ids.forEach((id) => slotOf.set(id, k)));
    const label = (id) => { const k = slotOf.get(id); const ids = slots[k] || [id]; return `W${k + 1}${ids.length > 1 ? String.fromCharCode(97 + ids.indexOf(id)) : ''}`; };
    return { ...t, slots, slotOf, label };
  };
  if (takt.trains?.length) return takt.trains.map((t) => withSlots({ ...t, wagons: t.wagonIds.map((id) => takt.wagons.find((w) => w.id === id)).filter(Boolean) }));
  return [withSlots({ id: 'main', name: 'Main train', start: takt.start, train: takt.train || [], wagonIds: (takt.wagons || []).map((w) => w.id), wagons: takt.wagons || [] })];
}
const tradeList = (s) => String(s || '').split(', ').map((x) => x.trim()).filter(Boolean);

// Master takt plan, pulled from the master schedule (Peter, Dec 16, 2026): each wagon-zone cell takes its dates from
// the master schedule tasks it matches in that zone (earliest start, latest finish). Planned = the imported dates,
// forecast = the dates after pushes and extensions carried through the schedule logic, plus lost days logged on the
// wagon-zone. A cell with no matching master task keeps the takt cadence (wagon i enters train position p in takt
// period p + i, plus its lost days) and is flagged fromMaster: false. Skipped zones pass through with zero duration.
export function computeTakt({ takt, activities, calendar, actuals, commitments, constraints, adjustments = [], today }) {
  const trains = trainsOf(takt).filter((t) => t.start && t.train?.length && t.wagons.length);
  if (!trains.length) return null;
  const T = Math.max(1, Math.min(20, Math.round(+takt.taktDays || 5)));
  const first = trains.reduce((m, t) => (t.start < m ? t.start : m), trains[0].start);
  // Working days from a year before the first train (master dates can start earlier than the train start).
  const wd = []; let d = addDays(first, -365); let guard = 0;
  const need = Math.max(...trains.map((t) => t.train.length + t.slots.length)) * T + 1160;
  while (wd.length < need && guard++ < 9000) { if (isWorking(d, calendar)) wd.push(d); d = addDays(d, 1); }
  const at = (k) => wd[Math.min(k, wd.length - 1)];
  const lost = lostDays(actuals, commitments, adjustments);
  const iOf = (d) => { const k = wd.findIndex((x) => x >= d); return k < 0 ? wd.length - 1 : k; };
  const areaOf = new Map();
  activities.filter((a) => a.category === 'areawide').forEach((a) => a.zones.forEach((z) => areaOf.set(z, a.area)));
  const cells = []; const out = [];
  trains.forEach((tr) => {
    let o = wd.findIndex((x) => x >= tr.start); if (o < 0) o = 0; // train start as a working-day index
    const F = []; const mine = [];
    tr.wagons.forEach((w, i) => {
      F[i] = [];
      const k = tr.slotOf.get(w.id) ?? i; // takt slot: stacked wagons share it
      const prevSlot = k > 0 ? tr.slots[k - 1].map((id) => tr.wagons.findIndex((x) => x.id === id)).filter((j) => j >= 0 && j < i) : [];
      const names = (w.match || []).map(norm);
      // A wagon is one trade: it takes only the master tasks of its trade (or ALL), unless none of them are its trade.
      const wt = tradeList(w.trade);
      const ofTrade = (l) => { if (!wt.length) return l; const f = l.filter((a) => { const at = tradeList(a.trade); return at.some((x) => wt.includes(x) || x.toUpperCase() === 'ALL'); }); return f.length ? f : l; };
      const skip = new Set(w.skip || []);
      tr.train.forEach((z, p) => {
        let ps = o + (p + k) * T, pf = ps + T - 1;
        if (skip.has(z)) { const ff = Math.max(ps - 1, p > 0 ? F[i][p - 1].ff : -1, ...prevSlot.map((j) => F[j][p].ff)); F[i][p] = { fs: ff + 1, ff }; return; }
        const raw = lost.get(w.id + '|' + z) || 0; const L = Math.ceil(raw);
        // The master schedule tasks this wagon covers in this zone.
        const mm = names.length ? ofTrade(activities.filter((a) => a.category === 'zone' && (a.zones || []).includes(z) && names.includes(norm(a.name)))) : [];
        let fs, ff;
        if (mm.length) {
          ps = iOf(mm.reduce((m, a) => ((a.baseStart || a.start) < m ? a.baseStart || a.start : m), mm[0].baseStart || mm[0].start));
          pf = iOf(mm.reduce((m, a) => ((a.baseFinish || a.finish) > m ? a.baseFinish || a.finish : m), mm[0].baseFinish || mm[0].finish));
          fs = iOf(mm.reduce((m, a) => (a.start < m ? a.start : m), mm[0].start));
          ff = iOf(mm.reduce((m, a) => (a.finish > m ? a.finish : m), mm[0].finish)) + L;
        } else { fs = ps; ff = pf + L; }
        F[i][p] = { fs, ff };
        const area = areaOf.get(z) || '';
        // Schedule % complete: the Area-wide activities it matches, or else the zone's own activities it matches.
        let sm = area && names.length ? activities.filter((a) => a.category === 'areawide' && a.area === area && names.includes(norm(a.name))) : [];
        if (sm.length) sm = ofTrade(sm);
        if (!sm.length && names.length) sm = ofTrade(activities.filter((a) => a.category === 'zone' && (a.zones || []).includes(z) && names.includes(norm(a.name))));
        const spct = sm.length ? sm.reduce((s, a) => s + (+a.pct || 0), 0) / sm.length : null;
        const logs = actuals.filter((e) => e.wagon === w.id && e.zone === z);
        const cons = constraints.filter((c) => c.status !== 'Cleared' && c.wagon === w.id && c.zone === z);
        const c = { key: w.id + '|' + z, fromMaster: mm.length > 0, master: mm.map((a) => a.name), i, slot: k, label: tr.label(w.id), p, train: tr.id, trainName: tr.name, wagon: w.id, wname: w.name, trade: w.trade || '', zone: z, ps: at(ps), pf: at(pf), fs: at(fs), ff: at(ff), lost: raw, slip: ff - pf, area, spct, logs, cons, blocked: cons.length > 0, color: wagonColor(i, tr.wagons.length) };
        const done = logs.some((e) => e.status === 'Completed');
        c.status = done ? 'complete' : !logs.length && spct === 100 ? 'complete-s' : c.blocked ? 'blocked' : c.ff < today ? 'overdue' : c.fs <= today && today <= c.ff ? 'active' : 'planned';
        mine.push(c); cells.push(c);
      });
    });
    const pe = mine.reduce((m, c) => (c.pf > m ? c.pf : m), ''), fe = mine.reduce((m, c) => (c.ff > m ? c.ff : m), '');
    out.push({ ...tr, cells: mine, plannedEnd: pe, forecastEnd: fe, slipEnd: wd.indexOf(fe) - wd.indexOf(pe) });
  });
  const plannedEnd = cells.reduce((m, c) => (c.pf > m ? c.pf : m), ''), forecastEnd = cells.reduce((m, c) => (c.ff > m ? c.ff : m), '');
  return { T, wd, cells, trains: out, plannedEnd, forecastEnd, slipEnd: wd.indexOf(forecastEnd) - wd.indexOf(plannedEnd) };
}

// Takt cells as schedule items, so Day / WWP / 6WL / 3D treat them like zone-specific work.
export const taktItems = (TP, takt) => !TP ? [] : TP.cells.map((c) => ({
  uid: 'tk:' + c.key, name: 'Takt · ' + c.wname, category: 'takt', zones: [c.zone], start: c.fs, finish: c.ff, pct: c.spct ?? 0, spct: c.spct,
  trade: c.trade, wagon: c.wagon, fromMaster: c.fromMaster, master: c.master, critical: false, milestone: false, path: 'Master takt plan', bucket: '', area: c.area, slip: c.slip, blocked: c.blocked, color: c.color,
  basis: `${c.trainName}: takt wagon ${c.label}, train position ${c.p + 1}`,
}));
