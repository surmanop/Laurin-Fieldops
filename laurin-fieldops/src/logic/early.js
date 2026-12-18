// Completed ahead of schedule (automatic): a field log entry marked Completed on a day before the task's planned
// finish. Planned finish = the imported schedule's finish (takt wagon-zone: its planned finish). Days early are
// working days on the project calendar. Recording only: the schedule dates of later tasks don't move.
import { makeWorkdays } from './forecast.js';

const cache = new WeakMap(); // derived -> (entry) => { d, planned } | null

export function earlyOf(data, derived) {
  if (cache.has(derived)) return cache.get(derived);
  const W = makeWorkdays(data.calendar, '2024-01-01', '2029-12-31');
  const fc = new Map(derived.FC.rows.map((a) => [a.uid, a]));
  const cell = new Map((derived.TP?.cells || []).map((c) => [c.wagon + '|' + c.zone, c]));
  const fn = (e) => {
    if (!e || e.status !== 'Completed') return null;
    const planned = e.wagon ? cell.get(e.wagon + '|' + e.zone)?.pf : e.activityUid != null ? fc.get(e.activityUid)?.baseFinish || fc.get(e.activityUid)?.finish : null;
    if (!planned || e.day >= planned) return null;
    const d = W.idx(planned) - W.idx(e.day);
    return d > 0 ? { d, planned } : null;
  };
  cache.set(derived, fn);
  return fn;
}
export const earlyTxt = (x) => (x ? `${x.d} working day${x.d === 1 ? '' : 's'} early` : '');
