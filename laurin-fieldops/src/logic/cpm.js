// Critical path from the master schedule's own logic links (CPM), in working days on the project calendar.
//
// Early dates = the schedule's dates (imported, or forecast after the pushes and extensions logged in the app), so
// constraints and progress MS Project applied are kept. The backward pass runs from the project finish (Substantial
// Completion if the schedule has it, else the latest finish) through every link:
//   FS: pred finish + 1 + lag <= succ start      SS: pred start + lag <= succ start
//   FF: pred finish + lag <= succ finish          SF: pred start + lag <= succ finish + 1
// (a milestone takes no day: a link into a milestone drops the +1).
// Total float = late finish - early finish. Critical = total float <= 0.
import { addDays } from './dates.js';
import { makeWorkdays } from './forecast.js';

export function cpm(rows, calendar, which = 'forecast', target = '') {
  const tasks = rows.filter((a) => a.category !== 'summary' && a.start && a.finish);
  if (!tasks.length) return null;
  const S = (a) => (which === 'imported' ? a.baseStart || a.start : a.start), F = (a) => (which === 'imported' ? a.baseFinish || a.finish : a.finish);
  let lo = S(tasks[0]), hi = F(tasks[0]);
  tasks.forEach((a) => { if (S(a) < lo) lo = S(a); if (F(a) > hi) hi = F(a); });
  const W = makeWorkdays(calendar, addDays(lo, -60), addDays(hi, 400));
  const T = new Map(tasks.map((a) => [a.uid, { a, ms: !!a.milestone, es: W.idx(S(a)), ef: W.idx(F(a)), preds: [], succs: [] }]));
  T.forEach((t) => { if (t.ms) t.ef = t.es; t.d = t.ef - t.es; });
  T.forEach((t) => (t.a.preds || []).forEach(([pu, type, lag]) => { const p = T.get(pu); if (!p || p === t) return; const l = { p, s: t, type: type || 'FS', lag: +lag || 0 }; t.preds.push(l); p.succs.push(l); }));
  // A milestone sits on its predecessor's finish day; the task after a milestone starts the next working day.
  const gap = (l) => (l.s.ms ? 0 : 1);
  // Relationship slack: working days between what the link requires and where the successor actually is.
  const relSlack = (l) => {
    const { p, s, type, lag } = l;
    if (type === 'SS') return s.es - (p.es + lag);
    if (type === 'FF') return s.ef - (p.ef + lag);
    if (type === 'SF') return s.ef + 1 - (p.es + lag);
    return s.es - (p.ef + gap(l) + lag);
  };
  const sc = tasks.filter((a) => /substantial completion/i.test(a.name)).sort((x, y) => F(y).localeCompare(F(x)))[0];
  const end = sc ? T.get(sc.uid) : [...T.values()].reduce((m, t) => (t.ef > m.ef ? t : m));
  // Late dates run back from the contract date when one is given (float then shows days ahead of / behind it),
  // otherwise from the forecast finish (float = days a task can slip before it moves the finish).
  const PE = target ? W.idx(target) : end.ef;
  T.forEach((t) => { t.lf = PE; });
  // Backward pass: relax every link until nothing changes (handles any order; stops on logic loops).
  const order = [...T.values()].sort((x, y) => y.ef - x.ef || y.es - x.es);
  let pass = 0, changed = true;
  while (changed && pass++ < 60) {
    changed = false;
    order.forEach((s) => {
      const ls = s.lf - s.d;
      s.preds.forEach((l) => {
        const p = l.p; let b;
        if (l.type === 'SS') b = ls - l.lag + p.d;
        else if (l.type === 'FF') b = s.lf - l.lag;
        else if (l.type === 'SF') b = s.lf + 1 - l.lag + p.d;
        else b = ls - gap(l) - l.lag;
        if (b < p.lf) { p.lf = b; changed = true; }
      });
    });
  }
  const loops = changed; // still changing after 60 passes: the links loop back on themselves somewhere
  T.forEach((t) => { t.tf = t.lf - t.ef; t.crit = t.tf <= 0; t.openEnd = !t.succs.length && t !== end; t.openStart = !t.preds.length; });
  // Driving path into the project finish: from the finish, step back through the predecessor link with the least
  // relationship slack (critical first) until a task has no predecessors.
  const path = []; const seen = new Set(); let cur = end;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const best = cur.preds.map((l) => ({ l, r: relSlack(l) })).sort((x, y) => x.r - y.r || x.l.p.tf - y.l.p.tf || y.l.p.ef - x.l.p.ef)[0];
    path.unshift({ t: cur, via: best ? best.l : null, slack: best ? best.r : null });
    cur = best ? best.l.p : null;
  }
  const at = (i) => W.at(i);
  const res = new Map([...T.values()].map((t) => [t.a.uid, { tf: t.tf, crit: t.crit, lateFinish: at(t.lf), lateStart: at(t.lf - t.d), openEnd: t.openEnd, openStart: t.openStart, preds: t.preds.length, succs: t.succs.length }]));
  return { res, behind: end.ef - PE, path: path.map((x) => ({ a: x.t.a, tf: x.t.tf, link: x.via ? `${x.via.type}${x.via.lag ? (x.via.lag > 0 ? '+' : '') + x.via.lag + 'd' : ''}` : '', slack: x.slack })), end: end.a, finish: at(PE), loops, which };
}
