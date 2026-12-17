import React, { useMemo } from 'react';
import { useApp } from '../store.jsx';
import { context, missingLogs, NO_TRADE, tradesOf } from '../logic/accountability.js';
import { zoneLabel } from './forms.jsx';
import { fmt } from '../logic/dates.js';

// Day screen: zone and takt tasks the schedule has running on this day with no field log entry yet, by trade,
// with the trade's foreman. Only for today and earlier working days (nothing is "missing" in the future).
export function NotLogged() {
  const { data, derived, day, today, working } = useApp();
  const res = useMemo(() => {
    if (!working || day > today) return null;
    const ctx = context(data, derived);
    const [{ on, miss }] = missingLogs(ctx, data, derived, [day]);
    const by = new Map();
    miss.forEach((a) => (a.category === 'takt' ? [a.trade || NO_TRADE] : tradesOf(a.trade)).forEach((t) => by.set(t, [...(by.get(t) || []), a])));
    return { on: on.length, miss: miss.length, groups: [...by].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])), foremen: ctx.foremen };
  }, [data, derived, day, today, working]);
  if (!res || !res.on) return null;
  return (
    <div className="card">
      <div className="card-h"><h2>Not logged yet</h2><span className={res.miss ? 'bad' : 'ok'}><b>{res.on - res.miss} of {res.on}</b> scheduled zone / takt tasks logged {day === today ? 'today' : fmt(day, 'wk')}</span></div>
      {res.miss ? (
        <details className="bucket"><summary>{res.miss} task{res.miss === 1 ? '' : 's'} with no entry, {res.groups.length} trade{res.groups.length === 1 ? '' : 's'}</summary>
          <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Trade</th><th>Foreman</th><th>Tasks with no entry</th></tr></thead>
            <tbody>{res.groups.map(([t, l]) => <tr key={t}><td>{t}</td><td>{res.foremen(t).join(', ') || 'Supers'}</td>
              <td>{l.map((a) => `${zoneLabel(a.zones[0] || '')}: ${a.category === 'takt' ? a.name.replace('Takt · ', '') + ' (takt)' : a.name}`).join(' · ')}</td></tr>)}</tbody></table></div>
        </details>
      ) : <p className="note">Every scheduled zone and takt task has an entry.</p>}
    </div>
  );
}
