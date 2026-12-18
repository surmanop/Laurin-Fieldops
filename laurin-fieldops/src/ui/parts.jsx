import React, { useEffect, useRef } from 'react';
import { fmt } from '../logic/dates.js';
import { STATUSES } from '../logic/schedule.js';
import { Confirmed, NotHappening, lastConfirm, readyFor } from './adjust.jsx';
import { EXT, isExtension } from '../logic/forecast.js';
import { PlaceButton } from './place.jsx';
import { useApp } from '../store.jsx';
import { earlyOf } from '../logic/early.js';

export const Mark = () => (
  <svg className="mark" viewBox="0 0 44 32" aria-hidden="true"><polygon className="mk-k" points="12,0 26,0 14,32 0,32" /><polygon className="mk-g" points="26,0 44,0 32,32 14,32" /></svg>
);
export const Kpi = ({ v, l, tone }) => (<div className={'kpi ' + (tone || '')}><div className="kv">{v}</div><div className="kl">{l}</div></div>);
export const Empty = ({ children }) => <p className="empty">{children}</p>;
// "Completed ahead of schedule": shown next to a Completed entry logged before the task's planned finish.
export function EarlyTag({ e }) {
  const { data, derived } = useApp();
  const x = derived ? earlyOf(data, derived)(e) : null;
  return x ? <span className="early" title={`Completed ${fmt(e.day, 'shortY')}, planned finish ${fmt(x.planned, 'shortY')}`}>✓ {x.d} d early</span> : null;
}
export const stClass = (s) => 'st st' + Math.max(0, STATUSES.indexOf(s));
export const Status = ({ s }) => <span className={stClass(s)}>{s}</span>;

export function Drawer({ title, onClose, children }) {
  const ref = useRef(null);
  // Focus the first field once, when the drawer opens. (This used to re-run whenever onClose changed, which is a new
  // function on every keystroke in most forms, so focus jumped back to the first field after each letter typed.)
  const closeRef = useRef(onClose); closeRef.current = onClose;
  useEffect(() => { ref.current?.querySelector('select, input, textarea, button')?.focus(); }, []);
  useEffect(() => { const k = (e) => e.key === 'Escape' && closeRef.current(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="drawer" role="dialog" aria-label={title} ref={ref}>
        <div className="drawer-h"><h2>{title}</h2><button type="button" className="btn ghost" onClick={onClose}>Close</button></div>
        {children}
      </div>
    </div>
  );
}

export const Field = ({ label, children, wide }) => (<label className={'field' + (wide ? ' wide' : '')}><span>{label}</span>{children}</label>);

// One schedule item: master schedule activity or takt wagon-zone.
export function Item({ a, entries = [], extra, tradeAs = '' }) {
  const { data } = useApp();
  const conf = lastConfirm(data.actuals, a);
  const ready = readyFor(data, a);
  const placer = a.placed ? data.users.find((u) => u.id === a.placed.by)?.name : '';
  return (
    <li className={'item' + (a.category === 'takt' ? ' takt' : '')} style={a.category === 'takt' ? { borderLeftColor: a.color } : undefined}>
      <div className="item-n">{a.name}</div>
      <div className="item-m">
        <span>{a.milestone ? 'Milestone ' + fmt(a.finish, 'shortY') : fmt(a.start) + ' – ' + fmt(a.finish, 'shortY')}</span>
        {a.category === 'takt'
          ? <span className={'tag ' + (a.slip > 0 ? 'bad' : '')}>{a.slip > 0 ? `+${a.slip} days vs takt plan` : 'On takt plan'}</span>
          : <span className="pct"><span className="pbar"><i style={{ width: Math.min(100, +a.pct || 0) + '%' }} /></span>{a.completedOn ? `100% · complete ${fmt(a.completedOn)}` : `${Math.round(+a.pct || 0)}% at status date`}</span>}
        {a.category === 'takt' && a.completedOn && <span className="tag ok">Complete {fmt(a.completedOn)}</span>}
        {a.trade && <span>{a.trade}</span>}
        {a.critical && <span className="tag bad">Critical</span>}
        {a.blocked && <span className="tag bad">Blocked</span>}
        {a.shift > 0 && <span className="tag bad" title={`Baseline ${fmt(a.baseStart)} – ${fmt(a.baseFinish, 'shortY')}`}>Pushed +{a.shift}d</span>}
        {a.ext > 0 && <span className="tag bad" title={`Baseline finish ${fmt(a.baseFinish, 'shortY')}`}>Extended +{a.ext}d</span>}
        {ready && <span className="tag ok" title={`Hand-over logged ${fmt(ready.day, 'shortY')}${ready.notes ? ': ' + ready.notes : ''}`}>Ready · {ready.activityName || 'predecessor'} complete {fmt(ready.day)}</span>}
        {conf && <span className="tag ok" title={conf.notes}>{conf.notes.split(':')[0]} {fmt(conf.day)}</span>}
        {a.placed && <span className="tag placed" title={`Schedule group: ${a.placed.from}`}>Placed by {placer || 'team'}{a.placed.at ? ` \u00b7 ${fmt(a.placed.at.slice(0, 10))}` : ''}</span>}
        <PlaceButton a={a} />
        {!a.completedOn && <Confirmed a={a} tradeAs={tradeAs} />}
        {!a.completedOn && <NotHappening a={a} />}
      </div>
      {(a.delays || []).length > 0 && <div className="delay-note">{a.delays.map((d) => <div key={d.id || d.at}><b>{isExtension(d) ? 'Extended' : 'Delay'}</b> +{d.days} working day{d.days === 1 ? '' : 's'}{isExtension(d) ? ' on the finish' : ''}{d.delayFrom ? ` from ${fmt(d.delayFrom, 'wk')}` : ` (logged ${fmt((d.at || '').slice(0, 10), 'wk')})`} · {isExtension(d) ? d.reason.slice(EXT.length) : d.reason}{d.note ? ` \u2014 ${d.note}` : ''}</div>)}</div>}
      {entries.length > 0 && <div className="item-a">{entries.map((e) => <span key={e.id}><Status s={e.status} /><EarlyTag e={e} /> {[e.trade, e.crew != null && e.crew !== '' ? e.crew + ' crew' : '', e.durationDays != null ? e.durationDays + (+e.durationDays === 1 ? ' day' : ' days') : '', e.notes, e.carried ? `day ${e.dayNo} of ${e.total} (logged ${fmt(e.day, 'wk')})` : ''].filter(Boolean).join(' · ')}</span>)}</div>}
      {extra}
    </li>
  );
}
