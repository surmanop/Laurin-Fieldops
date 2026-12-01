// Places schedule activities into zones. The rules live in the database (zoneRules, areaZones) so the
// owner can change them without code. Same logic runs in the browser (XML import) and in server/importer.
export function categorize(task, { zoneRules, areaZones, zones = [] }) {
  const chain = task.path ? task.path.split(' › ') : [];
  const top = chain[0] || '';
  const group = chain[chain.length - 1] || '';
  // Zone-based schedules (e.g. "Zone Schedule"): a task grouped under a takt zone code goes to that zone.
  if (group && zones.some((z) => z.code === group)) return { category: 'zone', zones: [group], area: '', bucket: '', basis: `Schedule group '${group}'` };
  const floor = chain.includes('Second Floor') ? 'L2' : chain.includes('Main Floor') ? 'L1' : '';
  for (const r of zoneRules) {
    if (r.group !== group) continue;
    if (r.floor && r.floor !== floor) continue;
    if (r.name && !new RegExp(r.name, 'i').test(task.name)) continue;
    return { category: 'zone', zones: r.zones, area: '', bucket: '', basis: r.basis };
  }
  // Zones written in a group's name, e.g. 'Gymnasium ( Zone 16 )', 'Zone 22 Science Superlab', 'Area 1 ( Zones 18,19,20 )',
  // 'Area 2 ( 4,7,8 )'. The deepest group that names zones wins. One zone = that zone; several = work across them.
  for (let i = chain.length - 1; i >= 1; i--) {
    const seg = chain[i];
    const m = /\bZones?\s+(\d+(?:\s*,\s*\d+)*)/i.exec(seg) || (/^Area\s+\d/i.test(seg) && /\(\s*(\d+(?:\s*,\s*\d+)*)\s*,?\s*\)/.exec(seg));
    if (!m) continue;
    const named = [...new Set(m[1].split(',').map((n) => `Zone ${+n}`))].filter((c) => zones.some((z) => z.code === c));
    if (!named.length) continue;
    if (named.length === 1) return { category: 'zone', zones: named, area: '', bucket: '', basis: `Group '${seg}' names ${named[0]}` };
    const label = seg.replace(/\s*\(.*$/, '').trim();
    return { category: 'areawide', zones: named, area: `${floor || 'L1'} ${label}`, bucket: '', basis: `Group '${seg}' names ${named.length} zones` };
  }
  if (top === 'Interior' && floor === 'L1' && /^Area \d$/.test(group)) {
    const area = 'L1 ' + group;
    const zones = areaZones.filter((a) => a.area === area).map((a) => a.zone);
    if (zones.length) return { category: 'areawide', zones, area, bucket: '', basis: `Schedule 'Main Floor ${group}'; Area mapping` };
  }
  if ((top === 'Structure' || top === 'Interior' || top === 'Interior Finishes') && chain.length > 1 && !chain.includes('Roofing')) {
    const fl = floor === 'L2' ? 'L2' : 'L1';
    const bucket = group === 'Washroom Final Finishes and Closeout' ? 'All washrooms · final finishes' : group.startsWith('Area') || group === 'Main Floor' || group === 'Second Floor' ? `${fl} · ${group}` : group === 'Interior Finishes' ? '' : `${fl} · ${group.replace('Level 2 ', '')}`;
    if (bucket) return { category: 'unplaced', zones: [], area: '', bucket, basis: 'Schedule tracks this by Area or group; zones not confirmed' };
  }
  return { category: 'site', zones: [], area: '', bucket: '', basis: '' };
}

// Team placements: a schedule activity the rules couldn't place, put into zones by hand (Owner or Super).
// Kept by MS Project unique ID, so they carry over when an updated schedule is loaded.
export function applyPlacements(data) {
  const pl = new Map((data.placements || []).map((p) => [p.uid, p]));
  if (!pl.size) return data;
  const activities = data.activities.map((a) => {
    const p = pl.get(a.uid);
    if (!p || !p.zones?.length || a.category !== 'unplaced') return a; // only tasks the rules couldn't place
    return { ...a, category: 'zone', zones: p.zones, area: '', placed: { by: p.by, at: p.at, from: a.bucket || a.category, basis: a.basis }, basis: 'Placed by the team' };
  });
  return { ...data, activities };
}
