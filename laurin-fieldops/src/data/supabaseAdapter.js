// Production data layer: Supabase (hosted Postgres). Tables and row-level security are in server/supabase/migrations.
// Configure VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env (see README).
import { createClient } from '@supabase/supabase-js';

export const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY);
const PROJECT = import.meta.env.VITE_PROJECT || 'WCHS';
export const mode = 'live';

const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
const sel = (t, q = '*') => supabase.from(t).select(q).eq('project', PROJECT);
// The Data API returns at most 1,000 rows per request (Supabase "Max rows"), so big tables are read in pages.
// Each page is ordered by the table's key so no row is skipped or repeated between pages.
const PAGE = 1000;
async function selAll(t, keys) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    let q = sel(t);
    keys.forEach((k) => { q = q.order(k, { ascending: true }); });
    const rows = must(await q.range(from, from + PAGE - 1));
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

// Column names in Postgres are snake_case; the app uses camelCase.
const toCamel = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.replace(/_([a-z])/g, (_, c) => c.toUpperCase()), v]));
const toSnake = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase()), v]));

// Tracker columns in construction sequence (the original WCHS tracker order). Rooms load sorted by task name, so re-sort here.
const TASK_ORDER = ['Fire Spray', 'Intumescent Paint', 'Masonry', 'Steel Stud', 'Plumbing Rough-ins', 'Electrical Rough-ins', 'HVAC Rough-ins', 'Sprinkler Rough-ins', 'Controls', 'Bulkheads', 'Backing', 'Drywall', 'Taping', 'Prime/Intermediate', 'T-Bar Grid', 'Ceiling Finishes', 'Millwork', 'Wall Tile', 'Doors & Hardware', 'Ceiling Tile', 'MEP Finishes', 'Flooring', 'Stage 2 Finishes', 'Final Paint', 'Deficiencies', 'Final Clean'];
const taskRank = (t) => { const i = TASK_ORDER.indexOf(t); return i < 0 ? TASK_ORDER.length : i; };

export async function loadProject() {
  const [project, zones, rooms, trades, areaZones, calendar, activities, takt, wagons, roomTasks, wagonTasks, zoneRules, users, versions, actuals, commitments, constraints, adjustments, invites, manpower, placements, extRequests, crews, meetingItems, readyChecks] = await Promise.all([
    supabase.from('projects').select('*').eq('code', PROJECT).single().then(must),
    sel('zones').order('sort_order').then(must), sel('rooms').then(must), supabase.from('trades').select('*').order('sort_order').then(must),
    sel('area_zones').then(must), sel('calendar_exceptions').then(must), selAll('activities', ['schedule_uid']),
    sel('takt_settings').single().then(must), sel('wagons').order('sequence').then(must), selAll('room_tasks', ['room', 'task']),
    sel('wagon_tasks').then(must), sel('zone_rules').order('priority').then(must), supabase.from('members_view').select('*').eq('project', PROJECT).then(must),
    sel('schedule_versions').order('loaded_at', { ascending: false }).then(must),
    selAll('actuals', ['id']), selAll('commitments', ['id']), selAll('constraints', ['id']), selAll('schedule_adjustments', ['at', 'id']),
    // Only owners can read invites (row-level security); everyone else gets an empty list.
    sel('invites').order('invited_at').then(must),
    selAll('manpower', ['day', 'trade']),
    selAll('zone_placements', ['schedule_uid']),
    // Foreman extension requests (server/supabase/migrations/014_foreman.sql). Empty until that migration has run.
    sel('extension_requests').order('requested_at', { ascending: false }).then(({ data, error }) => (error ? [] : data)),
    // Planned crew per schedule task (017_task_crews.sql). Empty until that migration has run.
    sel('task_crews').then(({ data, error }) => (error ? [] : data)),
    // Trade meeting items: safety, deliveries, inspections, roadblocks, parking lot (018_meeting_items.sql). Empty until it has run.
    sel('meeting_items').order('at').then(({ data, error }) => (error ? [] : data)),
    // Make-ready checks ticked at the trade meeting (019_ready_checks.sql). Empty until it has run.
    sel('ready_checks').then(({ data, error }) => (error ? [] : data)),
  ]);
  const rt = {}, rta = {}; roomTasks.forEach((r) => { (rt[r.room] ||= {})[r.task] = r.status; (rta[r.room] ||= {})[r.task] = r.updated_at || null; });
  const wt = {}; wagonTasks.forEach((r) => { (wt[r.wagon_id] ||= []).push(r.task); });
  return {
    project: { code: project.code, name: project.name, address: project.address, statusDate: project.status_date, contractCompletion: project.contract_completion || '' },
    zones: zones.map((z) => ({ code: z.zone_code, level: z.level, rooms: z.rooms, train: z.train, trainPos: z.train_position, order: z.sort_order, area: z.area, l1: z.plan_l1, l2: z.plan_l2, geo: z.geometry })),
    rooms: rooms.map((r) => ({ room: r.room, name: r.room_name, floor: r.floor, zone: r.zone_code || '' })),
    trades: trades.map((t) => t.name),
    areaZones: areaZones.map((a) => ({ area: a.area, group: a.schedule_group, zone: a.zone_code })),
    calendar: calendar.map((c) => ({ name: c.name, from: c.from_date, to: c.to_date })),
    activities: activities.map((a) => ({ ...toCamel(a), uid: a.schedule_uid, zones: a.zones || [], preds: a.preds || [] })),
    takt: { start: takt.train_start, taktDays: takt.takt_days, train: takt.train_order, note: takt.baseline_note, trains: trainsFromNote(takt.baseline_note), wagons: wagons.map((w) => ({ id: w.wagon_id, name: w.name, trade: w.trade, match: w.schedule_match || [], skip: w.skip_zones || [] })) },
    tasks: [...new Set(roomTasks.map((r) => r.task))].sort((a, b) => taskRank(a) - taskRank(b) || a.localeCompare(b)), roomTasks: rt, roomTaskAt: rta, wagonTasks: wt,
    zoneRules: zoneRules.map((r) => ({ group: r.schedule_group, name: r.name_pattern, floor: r.floor, zones: r.zones, basis: r.basis })),
    users: users.map((u) => ({ id: u.user_id, name: u.display_name, role: u.role, trades: u.trades || [] })),
    scheduleVersions: versions.map((v) => ({ name: v.name, statusDate: v.status_date, loaded: v.loaded_at?.slice(0, 10), count: v.activity_count })),
    actuals: actuals.map(toCamel), commitments: commitments.map(toCamel), constraints: constraints.map(toCamel),
    // target: a schedule uid (number) or a takt cell ('tk:w05|Zone 1')
    adjustments: adjustments.map((x) => ({ ...toCamel(x), target: x.target_uid ?? x.target_takt })),
    placements: placements.map((p) => ({ uid: p.schedule_uid, zones: p.zones || [], by: p.by, at: p.at })),
    manpower: manpower.map((m) => ({ day: m.day, trade: m.trade, headcount: m.headcount })),
    invites: invites.map((i) => ({ email: i.email, name: i.display_name, role: i.role, trades: i.trades || [], at: i.invited_at?.slice(0, 10) })),
    extRequests: extRequests.map((x) => ({ ...toCamel(x), target: x.target_uid ?? x.target_takt })),
    meetingItems: meetingItems.map(toCamel),
    readyChecks: readyChecks.reduce((m, r) => { if (r.ok) (m[r.target] ||= {})[r.item] = true; return m; }, {}),
    crews: Object.fromEntries(crews.map((c) => [c.schedule_uid, { crew: c.crew, source: c.source, note: c.note }])),
  };
}

// Realtime: any change to the field logs reloads the screen for everyone looking at it.
export function subscribe(fn) {
  const ch = supabase.channel('fieldops').on('postgres_changes', { event: '*', schema: 'public' }, () => fn()).subscribe(); // includes schedule_adjustments
  return () => supabase.removeChannel(ch);
}
// Daily site headcount: rows [{ trade, headcount }]; headcount null removes that trade for the day.
export async function saveManpower(day, rows) {
  const up = rows.filter((r) => r.headcount != null).map((r) => ({ project: PROJECT, day, trade: r.trade, headcount: r.headcount }));
  const del = rows.filter((r) => r.headcount == null).map((r) => r.trade);
  if (up.length) must(await supabase.from('manpower').upsert(up));
  if (del.length) must(await supabase.from('manpower').delete().eq('project', PROJECT).eq('day', day).in('trade', del));
}
// Put an unplaced schedule activity into zones (kept by MS Project unique ID across schedule updates).
export async function savePlacement(uid, zones) {
  const by = (await supabase.auth.getSession()).data.session?.user?.id;
  must(await supabase.from('zone_placements').upsert({ project: PROJECT, schedule_uid: uid, zones, by, at: new Date().toISOString() }));
}
// Planned crew for a schedule task; blank removes it.
export async function saveCrew(uid, crew, source = 'Trade screen') {
  if (crew === '' || crew == null) { must(await supabase.from('task_crews').delete().eq('project', PROJECT).eq('schedule_uid', uid)); return; }
  const by = (await supabase.auth.getSession()).data.session?.user?.id;
  must(await supabase.from('task_crews').upsert({ project: PROJECT, schedule_uid: uid, crew: Math.max(0, Math.round(+crew)), source, by, at: new Date().toISOString() }));
}
// Make-ready check at the trade meeting: target is a schedule UID or takt cell key, item labour|materials|equipment|tools|permissions.
export async function saveReady(target, item, ok) {
  if (!ok) { must(await supabase.from('ready_checks').delete().eq('project', PROJECT).eq('target', target).eq('item', item)); return; }
  must(await supabase.from('ready_checks').upsert({ project: PROJECT, target, item, ok: true, by: (await supabase.auth.getSession()).data.session?.user?.id, at: new Date().toISOString() }));
}
export async function removePlacement(uid) { must(await supabase.from('zone_placements').delete().eq('project', PROJECT).eq('schedule_uid', uid)); }
const TABLE = { actuals: 'actuals', commitments: 'commitments', constraints: 'constraints', adjustments: 'schedule_adjustments', meetingItems: 'meeting_items' };
export async function saveRecord(table, rec) {
  let r = { ...rec, project: PROJECT };
  if (table === 'adjustments') { const { target, ...rest } = r; r = { ...rest, targetUid: typeof target === 'number' ? target : null, targetTakt: typeof target === 'string' ? target : null }; }
  return toCamel(must(await supabase.from(TABLE[table]).upsert(toSnake(r)).select().single()));
}
// Change some fields of an existing row (a plain update, so roles that may edit but not create rows can use it).
export async function updateRecord(table, id, patch) { must(await supabase.from(TABLE[table]).update(toSnake(patch)).eq('project', PROJECT).eq('id', id)); }
export async function deleteRecord(table, id) { must(await supabase.from(TABLE[table]).delete().eq('id', id)); }
export async function setRoomTask(room, task, status) { must(await supabase.from('room_tasks').upsert({ project: PROJECT, room, task, status, updated_at: new Date().toISOString() })); }
// Several trains are kept as JSON in takt_settings.baseline_note ({ trains: [{ id, name, start, train, wagonIds }] }).
// train_start / train_order still hold the first train, so older readers keep working.
function trainsFromNote(note) { try { const j = JSON.parse(note || ''); return Array.isArray(j?.trains) && j.trains.length ? j.trains : null; } catch { return null; } }
export async function saveTakt(t) {
  const trains = t.trains?.length ? t.trains : null;
  const first = trains ? trains[0] : t;
  must(await supabase.from('takt_settings').update({ train_start: first.start, takt_days: t.taktDays, train_order: first.train, baseline_note: trains ? JSON.stringify({ trains }) : (trainsFromNote(t.note) ? null : t.note ?? null) }).eq('project', PROJECT));
  must(await supabase.rpc('replace_wagons', { p_project: PROJECT, p_wagons: t.wagons }));
}
export async function saveTrades(list) { must(await supabase.rpc('replace_trades', { p_trades: list })); }
export async function saveAreaZones(rows) { must(await supabase.rpc('replace_area_zones', { p_project: PROJECT, p_rows: rows })); }
export async function saveUserRole(id, role) { must(await supabase.from('memberships').update(role === 'Foreman' ? { role } : { role, trades: [] }).eq('project', PROJECT).eq('user_id', id)); }
export async function saveUserTrades(id, trades) { must(await supabase.from('memberships').update({ trades }).eq('project', PROJECT).eq('user_id', id)); }
// Add a person by email. Returns 'member' if they already have an account (access now), or 'invited'
// (their role is applied automatically the first time they sign in with that email).
export async function addMember(email, name, role, trades = []) {
  const args = { p_project: PROJECT, p_email: email, p_name: name, p_role: role };
  return must(await supabase.rpc('invite_member', role === 'Foreman' ? { ...args, p_trades: trades } : args));
}
// Owner sets a temporary password (no email needed): { email | userId, name, role, password }. Runs on the server (api/).
export async function setTempPassword(args) {
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  const r = await fetch('/api/set-temp-password', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ ...args, project: PROJECT }) });
  let body = {}; try { body = await r.json(); } catch (e) { /* not JSON */ }
  if (!r.ok) throw new Error(body.error || `Server error ${r.status}`);
  return body;
}
// Is the temporary-password server function set up (SUPABASE_SERVICE_ROLE_KEY in Vercel)? Checked before showing those controls.
export async function tempPasswordReady() {
  try { const r = await fetch('/api/set-temp-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); return r.status !== 500 && r.status !== 404; } catch (e) { return false; }
}
export async function setInviteRole(email, role) { must(await supabase.from('invites').update(role === 'Foreman' ? { role } : { role, trades: [] }).eq('project', PROJECT).eq('email', email)); }
export async function setInviteTrades(email, trades) { must(await supabase.from('invites').update({ trades }).eq('project', PROJECT).eq('email', email)); }
// Foreman extension requests: wait for an Owner or Super, who approves (adds the extension to the schedule) or rejects.
export async function requestExtension(r) {
  const { target, ...rest } = r;
  must(await supabase.from('extension_requests').insert(toSnake({ ...rest, project: PROJECT, targetUid: typeof target === 'number' ? target : null, targetTakt: typeof target === 'string' ? target : null })));
}
export async function decideExtension(id, approve, note = '') { return must(await supabase.rpc('decide_extension', { p_id: id, p_approve: approve, p_note: note })); }
export async function withdrawExtension(id) { must(await supabase.from('extension_requests').delete().eq('project', PROJECT).eq('id', id)); }
export async function removeInvite(email) { must(await supabase.from('invites').delete().eq('project', PROJECT).eq('email', email)); }
export async function replaceActivities(rows, version, clearAdjustments = true) { must(await supabase.rpc('replace_activities', { p_project: PROJECT, p_rows: rows, p_version: version, p_clear_adjustments: clearAdjustments })); }
export async function resetDemo() { throw new Error('Not available in the live app.'); }
