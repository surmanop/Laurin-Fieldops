import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../store.jsx';
import { DateBar, PlanView, zoneState } from '../ui/common.jsx';
import { EarlyTag, Empty, Item, Kpi, Status } from '../ui/parts.jsx';
import { confirmRecord, lastConfirm, pendingExt } from '../ui/adjust.jsx';
import { activeOn, isFor, onZone, ppc, STATUSES } from '../logic/schedule.js';
import { addDays, fmt, isWorking, mondayOf } from '../logic/dates.js';
import { isSpecialty, SPECIALTY, specialtyTrade } from '../ui/forms.jsx';

// Zones in ascending order: Zone 1 … Zone 25 by number, then the other codes A–Z (C1, EL, R-107, ST1, W1 …).
const zoneSort = (a, b) => {
  const n = (c) => (/^Zone \d+$/.test(c) ? +c.slice(5) : null);
  const x = n(a.code), y = n(b.code);
  if (x != null && y != null) return x - y;
  if (x != null) return -1;
  if (y != null) return 1;
  return a.code.localeCompare(b.code, undefined, { numeric: true });
};

export default function Trades() {
  const { data, derived, day, can, user, api, write, foreman, myTrades, owns, ownsTrade } = useApp();
  const week = mondayOf(day);
  // Only names on the trade list (Setup › Trade list). Work logged under an old name stays in the field log and reports.
  const trades = data.trades;
  const [trade, setTrade] = useState((foreman && trades.find((t) => myTrades.includes(t))) || trades[0] || '');
  const zones = useMemo(() => [...data.zones].sort(zoneSort), [data]);

  // Form: one task, several zones. Crew is entered per zone, so totals aren't double counted.
  const blank = { task: '', status: 'Unscheduled work', pct: '', days: '', notes: '', item: '', spec: '' };
  const [f, setF] = useState(blank);
  const [picked, setPicked] = useState({}); // zone code -> crew ('' allowed)
  const [msg, setMsg] = useState('');
  const codes = Object.keys(picked);
  const today = useMemo(() => activeOn(derived.items, day, data.calendar), [derived, day, data]);
  // Linking to a scheduled activity is offered when exactly one zone is ticked (same as Log actual on the Day screen).
  const opts = codes.length === 1 ? today.filter((a) => onZone(a, codes[0]) && owns(a)) : [];
  const sel = opts.find((a) => String(a.uid) === f.item);
  const toggle = (code) => setPicked((p) => { const n = { ...p }; if (code in n) delete n[code]; else n[code] = ''; return n; });

  const save = async () => {
    setMsg('');
    if (!trade) return setMsg('Pick a trade.');
    if (trade === SPECIALTY && !f.spec.trim()) return setMsg('Say which specialty, e.g. Lockers.');
    const as = trade === SPECIALTY ? specialtyTrade(f.spec).trim() : trade; // saved trade name
    if (!codes.length) return setMsg('Tick at least one zone.');
    if (!sel && !f.task.trim()) return setMsg('Describe the task.');
    const ordered = zones.filter((z) => z.code in picked).map((z) => z.code);
    const ok = await write(async () => {
      for (const zone of ordered) {
        await api.saveRecord('actuals', {
          day, zone,
          activityUid: sel && sel.category !== 'takt' ? sel.uid : null, wagon: sel && sel.category === 'takt' ? sel.wagon : '', activityName: sel ? sel.name : '',
          status: sel ? f.status : 'Unscheduled work', trade: as,
          crew: picked[zone] === '' ? null : +picked[zone], durationDays: f.days === '' ? null : +f.days, pct: f.pct === '' ? null : +f.pct,
          notes: [f.task.trim(), f.notes.trim()].filter(Boolean).join(' · '),
          by: user.id, at: new Date().toISOString(),
        });
      }
    }, `${as}: logged in ${ordered.length} zone${ordered.length === 1 ? '' : 's'}`);
    if (ok) { setF(blank); setPicked({}); }
  };

  // This trade's work for the week, grouped by zone.
  const wkEnd = addDays(week, 6);
  const isMine = (t) => (trade === SPECIALTY ? isSpecialty(t) : t === trade); // "Specialty" shows every named specialty
  const mine = data.actuals.filter((e) => isMine(e.trade) && e.day >= week && e.day <= wkEnd).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const byZone = zones.map((z) => [z.code, mine.filter((e) => e.zone === z.code)]).filter(([, l]) => l.length)
    .concat([...new Set(mine.map((e) => e.zone))].filter((c) => !zones.some((z) => z.code === c)).map((c) => [c, mine.filter((e) => e.zone === c)]));
  const P = ppc(data.commitments.filter((c) => isMine(c.trade) && c.week === week));
  const P8 = ppc(data.commitments.filter((c) => isMine(c.trade) && c.week >= addDays(week, -49) && c.week <= week));
  const crewDays = mine.reduce((s, e) => s + (+e.crew || 0), 0);

  return (
    <section className="screen">
      <DateBar />
      <div className="card">
        <h2>Trade</h2>
        <div className="row" style={{ gap: 6 }}>{trades.map((t) => <button type="button" key={t} className={'btn small' + (t === trade ? ' primary' : '')} aria-pressed={t === trade} onClick={() => setTrade(t)}>{t}</button>)}</div>
      </div>
      {trade && (
        <>
          <div className="kpis">
            <Kpi v={P.pct == null ? '—' : P.pct + '%'} l={`PPC this week (${P.done} of ${P.total} commitments)`} />
            <Kpi v={P8.pct == null ? '—' : P8.pct + '%'} l={`PPC last 8 weeks (${P8.done} of ${P8.total})`} />
            <Kpi v={mine.length} l="Actuals logged this week" tone="mute" />
            <Kpi v={byZone.length} l="Zones worked this week" tone="mute" />
            <Kpi v={crewDays} l="Crew-days this week" tone="mute" />
          </div>
          <TradeToday trade={trade} />
          {ownsTrade(trade) && (
            <div className="card">
              <h2>Log {trade} work · {fmt(day, 'long')}</h2>
              <p className="note">Tick every zone the task happened in. One actual is saved per zone, with that zone's crew. To link it to a scheduled activity, tick a single zone.</p>
              <div className="form">
                {trade === SPECIALTY && <label className="field"><span>Which specialty</span><input value={f.spec} maxLength={60} onChange={(e) => setF({ ...f, spec: e.target.value })} placeholder="e.g. Lockers" /></label>}
                <label className="field wide"><span>Task</span><input value={f.task} maxLength={200} onChange={(e) => setF({ ...f, task: e.target.value })} placeholder="e.g. Board ceilings, level 2 corridor" /></label>
                {codes.length === 1 && (
                  <label className="field"><span>Scheduled activity (optional)</span>
                    <select value={f.item} onChange={(e) => setF({ ...f, item: e.target.value, status: e.target.value ? 'Worked as planned' : 'Unscheduled work' })}>
                      <option value="">Not on the schedule</option>{opts.map((a) => <option key={a.uid} value={a.uid}>{a.name}</option>)}
                    </select></label>
                )}
                <label className="field"><span>Status</span>
                  <select value={sel ? f.status : 'Unscheduled work'} disabled={!sel} onChange={(e) => setF({ ...f, status: e.target.value })}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select></label>
                <label className="field"><span>Duration (days the task took)</span><input type="number" min="0" max="999" step="0.5" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} placeholder="optional" /></label>
                <label className="field"><span>Field % complete</span><input type="number" min="0" max="100" value={f.pct} onChange={(e) => setF({ ...f, pct: e.target.value })} /></label>
                <label className="field wide"><span>Notes</span><textarea value={f.notes} maxLength={800} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
              </div>
              <h3 style={{ margin: '14px 0 6px' }}>Zones{codes.length ? ` · ${codes.length} ticked` : ''}</h3>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 6 }}>
                {zones.map((z) => (
                  <div key={z.code} className="row" style={{ gap: 4, border: '1px solid var(--line)', borderRadius: 6, padding: '4px 6px', background: z.code in picked ? 'rgba(56,137,58,.10)' : 'transparent' }}>
                    <label className="inline" style={{ color: 'inherit', flex: 1 }} title={z.rooms}><input type="checkbox" checked={z.code in picked} onChange={() => toggle(z.code)} /> {z.code}</label>
                    {z.code in picked && <input type="number" min="0" max="500" value={picked[z.code]} onChange={(e) => setPicked({ ...picked, [z.code]: e.target.value })} placeholder="crew" aria-label={`Crew in ${z.code}`} style={{ width: 58 }} />}
                  </div>
                ))}
              </div>
              <div className="form-a" style={{ marginTop: 12 }}><button type="button" className="btn primary" onClick={save}>Log in {codes.length || ''} zone{codes.length === 1 ? '' : 's'}</button><button type="button" className="btn" onClick={() => setPicked({})} disabled={!codes.length}>Clear zones</button><span className="msg bad">{msg}</span></div>
            </div>
          )}
          <TradeLoad trade={trade} />
          <TradeTasks trade={trade} />
          <div className="card">
            <h2>{trade} by zone · week of {fmt(week, 'shortY')}</h2>
            {byZone.length ? byZone.map(([code, list]) => (
              <details key={code} className="bucket" open>
                <summary>{code} <span>· {list.length} entr{list.length === 1 ? 'y' : 'ies'} · {list.reduce((s, e) => s + (+e.crew || 0), 0)} crew-days</span></summary>
                <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Day</th><th>Work</th><th>Status</th><th>Crew</th><th>Days</th><th>%</th><th>Notes</th><th>By</th><th /></tr></thead>
                  <tbody>{list.map((e) => (
                    <tr key={e.id}><td>{fmt(e.day, 'wk')}</td><td>{e.activityName || 'Unscheduled'}{trade === SPECIALTY && <small className="sub">{e.trade}</small>}</td><td><Status s={e.status} /><EarlyTag e={e} /></td><td>{e.crew ?? ''}</td><td>{e.durationDays ?? ''}</td><td>{e.pct != null ? e.pct + '%' : ''}</td><td>{e.notes}</td><td>{data.users.find((u) => u.id === e.by)?.name || e.byName || ''}</td>
                      <td>{can('log') && (e.by === user.id || can('plan')) && <button type="button" className="link" onClick={() => write(() => api.deleteRecord('actuals', e.id), 'Entry deleted')}>Delete</button>}</td></tr>))}</tbody></table></div>
              </details>
            )) : <Empty>No {trade} work logged this week.</Empty>}
          </div>
        </>
      )}
    </section>
  );
}

// Schedule tasks assigned to this trade (the schedule's Resource), plus tasks assigned to ALL.
const RANGES = [['week', 'This week'], ['six', 'Next 6 weeks'], ['all', 'Whole schedule']];
const hasTrade = (a, t) => (a.trade || '').split(', ').some((x) => x === t || x.toUpperCase() === 'ALL');
function TradeTasks({ trade }) {
  const { derived, day } = useApp();
  const [range, setRange] = useState('week');
  const from = mondayOf(day), to = range === 'week' ? addDays(from, 6) : addDays(from, 41);
  const list = derived.items.filter((a) => a.category !== 'takt' && hasTrade(a, trade) && (range === 'all' || (a.start <= to && a.finish >= from)))
    .sort((x, y) => (x.start < y.start ? -1 : x.start > y.start ? 1 : (x.zones[0] || '').localeCompare(y.zones[0] || '', undefined, { numeric: true })));
  const where = (a) => (a.zones.length ? a.zones.join(', ') : a.bucket || a.path.split(' \u203a ').slice(-1)[0] || 'Site');
  return (
    <div className="card">
      <div className="card-h"><h2>{trade} · scheduled tasks</h2>
        <div className="seg">{RANGES.map(([k, l]) => <button type="button" key={k} className={range === k ? 'on' : ''} onClick={() => setRange(k)}>{l}</button>)}</div></div>
      <p className="note">From the schedule's Resource assignments{range === 'all' ? '' : `, ${range === 'week' ? 'week of ' + fmt(from, 'shortY') : fmt(from, 'shortY') + ' \u2013 ' + fmt(to, 'shortY')}`}. Tasks assigned to ALL are included.</p>
      {list.length ? (
        <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Zone</th><th>Task</th><th>Start</th><th>Finish</th><th>Assigned</th><th>%</th></tr></thead>
          <tbody>{list.map((a) => (
            <tr key={a.uid} className={a.shift > 0 ? 'od' : ''}><td>{where(a)}</td><td>{a.name}{a.shift > 0 && <small className="sub">Pushed +{a.shift} working days</small>}</td><td className="nowrap">{fmt(a.start, 'wk')}</td><td className="nowrap">{fmt(a.finish, 'shortY')}</td><td>{a.trade}</td><td>{Math.round(+a.pct || 0)}%</td></tr>))}</tbody></table></div>
      ) : <Empty>No {trade} tasks in the schedule {range === 'all' ? '' : 'for this period'}.</Empty>}
    </div>
  );
}

// Today's scheduled tasks for this trade, with Confirmed / Extend on each, so a foreman can review and confirm
// all of their tasks in one place. Same tasks and same Confirmed button as the Day screen.
const zoneNum = (a) => { const z = a.zones[0] || ''; return /^Zone \d+$/.test(z) ? [0, +z.slice(5), ''] : [z ? 1 : 2, 0, z]; };
function TradeToday({ trade }) {
  const { data, derived, day, owns, write, api, user } = useApp();
  const [ask, setAsk] = useState(false);
  const list = useMemo(() => activeOn(derived.items, day, data.calendar)
    .filter((a) => !a.milestone && (a.trade || '').split(', ').includes(trade))
    .sort((x, y) => { const p = zoneNum(x), q = zoneNum(y); return p[0] - q[0] || p[1] - q[1] || p[2].localeCompare(q[2], undefined, { numeric: true }) || (x.finish < y.finish ? -1 : x.finish > y.finish ? 1 : 0); }),
  [derived, day, data, trade]);
  const doneToday = (a) => { const c = lastConfirm(data.actuals, a); return c && c.day === day; };
  const open = list.filter((a) => owns(a) && !doneToday(a) && !pendingExt(data, a));
  const confirmed = list.filter(doneToday).length;
  const confirmAll = async () => {
    const ok = await write(async () => { for (const a of open) await api.saveRecord('actuals', confirmRecord(a, data, day, user.id, '', trade)); },
      `${trade}: ${open.length} task${open.length === 1 ? '' : 's'} confirmed for ${fmt(day, 'shortY')}`);
    if (ok) setAsk(false);
  };
  const where = (a) => (a.zones.length ? a.zones.join(', ') : a.bucket || a.path.split(' \u203a ').slice(-1)[0] || 'Site');
  const groups = [...new Set(list.map(where))].map((k) => [k, list.filter((a) => where(a) === k)]);
  // Map, as on the Day screen: this trade's zones with work today; tap a zone to jump to its tasks below.
  const [sel, setSel] = useState(null);
  const state = useMemo(() => zoneState(list, data.actuals.filter((e) => e.day === day && e.trade === trade)), [list, data, day, trade]);
  const gid = (k) => 'tz-' + k.replace(/\W/g, '');
  const pick = (code) => { setSel(code); const g = groups.find(([k, l]) => l.some((a) => (a.zones || []).includes(code))); if (g) setTimeout(() => document.getElementById(gid(g[0]))?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 30); };
  return (
    <div className="card">
      <div className="card-h"><h2>{trade} · today's tasks · {fmt(day, 'long')}</h2>
        {open.length > 0 && (ask
          ? <div className="row" style={{ gap: 6 }}><span>Confirm the expected completion of {open.length} task{open.length === 1 ? '' : 's'}?</span><button type="button" className="btn small okb" onClick={confirmAll}>Yes, confirm all</button><button type="button" className="btn small" onClick={() => setAsk(false)}>Cancel</button></div>
          : <button type="button" className="btn small okb" onClick={() => setAsk(true)}>Confirm all {open.length}</button>)}
      </div>
      <p className="note">{list.length ? `${confirmed} of ${list.length} confirmed today. ` : ''}Tasks on the schedule (and takt plan) for {trade} today. Confirm each expected completion, or extend it{owns({ trade }) ? '' : ' (view only)'}. Confirm all skips tasks already confirmed today and tasks waiting on an extension.</p>
      {isWorking(day, data.calendar) && state.size > 0 && <>
        <p className="note">Where {trade} works today. Filled tag: zone-specific or takt work. Outlined: Area-wide work only. ✓ = logged today. Tap a tag to jump to that zone's tasks.</p>
        <PlanView state={state} onPick={pick} selected={sel} />
      </>}
      {!isWorking(day, data.calendar) ? <Empty>Not a working day.</Empty>
        : groups.length ? groups.map(([k, l]) => (
          <details key={k} id={gid(k)} className="bucket" style={sel && l.some((a) => (a.zones || []).includes(sel)) ? { outline: '2px solid var(--green)', outlineOffset: 4, borderRadius: 4 } : undefined} open><summary>{k} <span>· {l.length}</span></summary>
            <ul className="items">{l.map((a) => <Item key={a.uid} a={a} tradeAs={trade} entries={data.actuals.filter((e) => e.day === day && isFor(e, a))} />)}</ul></details>))
        : <Empty>No {trade} tasks scheduled today.</Empty>}
    </div>
  );
}

// Forecast workload: how many of this trade's schedule tasks run on each working day (forecast dates, so pushes and
// extensions are included). Counts master schedule tasks with this trade as a Resource. Takt cells are left out
// because each wagon repeats schedule tasks (it would double count), and tasks assigned to ALL are left out.
const LOAD = [['2w', '2 weeks', 13], ['6w', '6 weeks', 41], ['3m', '3 months', 90], ['all', 'To the end', 0]];
function useWidth() {
  const ref = useRef(null); const [w, setW] = useState(0);
  useEffect(() => { const el = ref.current; if (!el) return undefined; const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width)))); ro.observe(el); return () => ro.disconnect(); }, []);
  return [ref, w];
}
function TradeLoad({ trade }) {
  const { data, derived, day, can, api, write } = useApp();
  const [range, setRange] = useState('6w');
  const [metric, setMetric] = useState('tasks');
  const [pick, setPick] = useState(null);
  const [hover, setHover] = useState(null);
  const [ref, W] = useWidth();
  const crews = data.crews || {};
  const crewOf = (a) => (crews[a.uid] ? +crews[a.uid].crew : null);
  const tasks = useMemo(() => derived.items.filter((a) => a.category !== 'takt' && !a.milestone && (a.trade || '').split(', ').includes(trade) && +a.pct < 100), [derived, trade]);
  const from = mondayOf(day);
  const last = tasks.reduce((m, a) => (a.finish > m ? a.finish : m), from);
  const span = LOAD.find((r) => r[0] === range)[2];
  const to = span ? addDays(from, span) : last;
  const days = useMemo(() => {
    const out = []; let d = from;
    for (let i = 0; i < 800 && d <= to; i++, d = addDays(d, 1)) {
      if (!isWorking(d, data.calendar)) continue;
      const on = activeOn(tasks, d, data.calendar);
      const crew = on.reduce((s, a) => s + (crewOf(a) || 0), 0);
      out.push({ d, n: on.length, crew, noCrew: on.filter((a) => crewOf(a) == null).length, zones: new Set(on.flatMap((a) => (a.zones.length ? a.zones : ['site']))).size, list: on });
    }
    return out;
  }, [tasks, from, to, data]); // eslint-disable-line
  const val = (x) => (metric === 'crew' ? x.crew : x.n);
  const unit = metric === 'crew' ? ['worker', 'workers'] : ['task', 'tasks'];
  const max = Math.max(1, ...days.map(val));
  const peak = days.reduce((m, x) => (val(x) > (m ? val(m) : -1) ? x : m), null);
  const ahead = days.filter((x) => x.d >= day);
  const avg = ahead.length ? ahead.reduce((s, x) => s + val(x), 0) / ahead.length : 0;
  const withCrew = tasks.filter((a) => crewOf(a) != null).length;
  const step = max <= 5 ? 1 : max <= 10 ? 2 : max <= 25 ? 5 : max <= 50 ? 10 : 20;
  const top = Math.ceil(max / step) * step;
  const H = 200, L = 30, R = 8, T = 10, B = 26;
  const pw = W - L - R, ph = H - T - B;
  const slot = days.length ? pw / days.length : pw;
  const bw = Math.max(1, Math.min(28, slot - 2));
  const y = (v) => T + ph - (v / top) * ph;
  const ticks = []; for (let v = 0; v <= top; v += step) ticks.push(v);
  const labelEvery = Math.max(1, Math.ceil(60 / slot));
  const sel = days.find((x) => x.d === pick);
  const hv = days.find((x) => x.d === hover);
  const where = (a) => (a.zones.length ? a.zones.join(', ') : a.bucket || a.path.split(' \u203a ').slice(-1)[0] || 'Site');
  const editCrew = can('plan');
  const saveCrew = (a, v) => { const cur = crewOf(a); const next = v === '' ? null : Math.max(0, Math.round(+v)); if (next === cur) return; write(() => api.saveCrew(a.uid, next == null ? '' : next), next == null ? `${a.name}: crew cleared` : `${a.name}: crew ${next}`); };
  return (
    <div className="card">
      <div className="card-h" style={{ flexWrap: 'wrap', gap: 8 }}><h2>{trade} · {metric === 'crew' ? 'crew per day' : 'tasks per day'} (forecast)</h2>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <div className="seg">{[['tasks', 'Tasks'], ['crew', 'Crew']].map(([k, l]) => <button type="button" key={k} className={metric === k ? 'on' : ''} onClick={() => setMetric(k)}>{l}</button>)}</div>
          <div className="seg">{LOAD.map(([k, l]) => <button type="button" key={k} className={range === k ? 'on' : ''} onClick={() => { setRange(k); setPick(null); }}>{l}</button>)}</div>
        </div></div>
      <div className="kpis">
        <Kpi v={peak ? val(peak) : 0} l={peak && val(peak) ? `Peak day: ${fmt(peak.d, 'wk')}` : 'Peak day'} />
        <Kpi v={avg ? avg.toFixed(1) : '0'} l={`Average ${unit[1]} per working day, today on`} tone="mute" />
        {metric === 'crew'
          ? <Kpi v={`${withCrew} of ${tasks.length}`} l="Open tasks with a crew size" tone={withCrew < tasks.length ? 'warn' : 'mute'} />
          : <Kpi v={tasks.length} l="Open tasks on the schedule" tone="mute" />}
      </div>
      <div ref={ref} style={{ position: 'relative', width: '100%', minWidth: 0, overflow: 'hidden' }}>
        {!W ? null : days.length ? (
          <svg width={W} height={H} role="img" aria-label={`${trade} ${unit[1]} per working day, ${fmt(from, 'shortY')} to ${fmt(to, 'shortY')}. Peak ${peak ? val(peak) : 0}.`} onMouseLeave={() => setHover(null)} style={{ display: 'block', fontFamily: 'var(--f-data)', fontSize: 11 }}>
            {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--line)" strokeWidth={v ? 1 : 1.5} /><text x={L - 6} y={y(v) + 4} textAnchor="end" fill="var(--muted)">{v}</text></g>)}
            {days.map((x, i) => {
              const cx = L + i * slot + slot / 2; const v = val(x); const h = (v / top) * ph; const past = x.d < day;
              return (
                <g key={x.d} onMouseEnter={() => setHover(x.d)} onClick={() => setPick(pick === x.d ? null : x.d)} style={{ cursor: 'pointer' }}>
                  <rect x={L + i * slot} y={T} width={slot} height={ph} fill={x.d === pick ? 'var(--green-soft)' : 'transparent'} />
                  {v > 0 && <path d={`M${cx - bw / 2},${y(0)} V${y(0) - h + Math.min(4, h)} Q${cx - bw / 2},${y(0) - h} ${cx - bw / 2 + Math.min(4, bw / 2)},${y(0) - h} H${cx + bw / 2 - Math.min(4, bw / 2)} Q${cx + bw / 2},${y(0) - h} ${cx + bw / 2},${y(0) - h + Math.min(4, h)} V${y(0)} Z`} fill="var(--green)" opacity={past ? 0.45 : 1} />}
                  {metric === 'crew' && x.noCrew > 0 && <circle cx={cx} cy={y(0) - h - 6} r={2.5} fill="var(--warn)" />}
                  {(i % labelEvery === 0) && <text x={cx} y={H - 8} textAnchor={cx > W - R - 24 ? 'end' : cx < L + 24 ? 'start' : 'middle'} fill="var(--muted)">{fmt(x.d)}</text>}
                  {x.d === day && <line x1={cx} x2={cx} y1={T} y2={y(0)} stroke="var(--fg)" strokeDasharray="3 3" />}
                </g>
              );
            })}
          </svg>
        ) : <Empty>No working days in this range.</Empty>}
        {hv && (
          <div className="tip" style={{ position: 'absolute', top: 4, left: Math.max(0, Math.min(W - 202, L + days.indexOf(hv) * slot)), background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 6, padding: '6px 8px', pointerEvents: 'none', fontSize: '.85rem', boxShadow: '0 2px 8px rgba(0,0,0,.12)', width: 200 }}>
            <b>{fmt(hv.d, 'wk')}</b><br />{hv.n} task{hv.n === 1 ? '' : 's'} in {hv.zones} zone{hv.zones === 1 ? '' : 's'}<br />{hv.crew} worker{hv.crew === 1 ? '' : 's'} planned{hv.noCrew ? <><br /><span className="bad">{hv.noCrew} task{hv.noCrew === 1 ? '' : 's'} with no crew set</span></> : null}<br /><span className="sub">Click for the list</span>
          </div>
        )}
      </div>
      <p className="note">Working days only, using forecast dates (pushes and extensions included). Counts {trade} tasks on the master schedule that aren't complete; tasks assigned to ALL and takt cells (which repeat schedule tasks) are not counted. {metric === 'crew' ? 'Crew is the planned crew per task (first loaded from the Miro pull plan board); tasks with no crew set count as 0 and are marked with a dot. ' : ''}Faded bars are past days; the dashed line is the selected day.</p>
      {sel && (
        <div className="tbl-wrap"><table className="tbl"><caption style={{ textAlign: 'left', fontWeight: 700, padding: '4px 0' }}>{fmt(sel.d, 'long')} · {sel.n} task{sel.n === 1 ? '' : 's'} · {sel.crew} worker{sel.crew === 1 ? '' : 's'} planned</caption>
          <thead><tr><th>Zone</th><th>Task</th><th>Start</th><th>Finish</th><th>Assigned</th><th>Crew</th></tr></thead>
          <tbody>{sel.list.map((a) => {
            const c = crewOf(a); const src = crews[a.uid]?.source;
            return (<tr key={a.uid}><td>{where(a)}</td><td>{a.name}</td><td className="nowrap">{fmt(a.start, 'wk')}</td><td className="nowrap">{fmt(a.finish, 'shortY')}</td><td>{a.trade}</td>
              <td title={src ? `Source: ${src}` : 'No crew set'}>{editCrew
                ? <input key={a.uid + ':' + (c ?? '')} type="number" min="0" max="200" defaultValue={c ?? ''} placeholder="not set" aria-label={`Crew for ${a.name}`} style={{ width: 70 }} onBlur={(e) => saveCrew(a, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
                : (c ?? <span className="bad">not set</span>)}</td></tr>);
          })}</tbody></table></div>
      )}
    </div>
  );
}
