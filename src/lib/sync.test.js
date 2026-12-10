import { describe, it, expect, beforeEach, vi } from 'vitest';

// ---- In-memory stand-in for the user_progress table -------------------------
//
// Implements only the query shapes sync.js uses, with the semantics that matter:
// rows come back as fresh copies with object keys reordered (as Postgres jsonb
// does), insert conflicts on user_id, and update applies only when every filter
// matches — which is what makes the compare-and-swap work.
const db = { row: null, writes: 0, beforeUpdate: null };

function reorder(value) {
  if (Array.isArray(value)) return value.map(reorder);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().reverse().map((k) => [k, reorder(value[k])]));
  }
  return value;
}

function query() {
  const filters = [];
  let op = 'select';
  let payload = null;
  const exec = async () => {
    const matches = () => db.row && filters.every(([col, v]) => (db.row[col] ?? null) === v);
    if (op === 'insert') {
      if (db.row) return { error: { code: '23505', message: 'duplicate key' } };
      db.row = structuredClone(payload);
      db.writes += 1;
      return { error: null };
    }
    if (op === 'update') {
      if (db.beforeUpdate) { const fn = db.beforeUpdate; db.beforeUpdate = null; fn(); }
      if (!matches()) return { data: [], error: null };
      db.row = { ...db.row, ...structuredClone(payload) };
      db.writes += 1;
      return { data: [{ user_id: db.row.user_id }], error: null };
    }
    return { data: matches() ? reorder(structuredClone(db.row)) : null, error: null };
  };
  const b = {
    select() { return b; },
    eq(col, v) { filters.push([col, v]); return b; },
    is(col, v) { filters.push([col, v]); return b; },
    insert(p) { op = 'insert'; payload = p; return b; },
    update(p) { op = 'update'; payload = p; return b; },
    maybeSingle: exec,
    then(resolve, reject) { return exec().then(resolve, reject); },
  };
  return b;
}

vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: () => query() } }));

// ---- One localStorage per simulated device ----------------------------------
function makeStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}
const deviceA = makeStorage();
const deviceB = makeStorage();
const on = (device) => { globalThis.localStorage = device; };
const readProgress = (device) => JSON.parse(device.getItem('tradeiq_progress'));
const setProgress = (device, topics) =>
  device.setItem('tradeiq_progress', JSON.stringify({ total_xp: 0, courses: { ifrs: { completed_topics: topics } } }));

const { pushToCloud, syncOnLogin, setSyncUser } = await import('@/lib/sync');
const USER = 'user-1';

beforeEach(() => {
  db.row = null;
  db.writes = 0;
  db.beforeUpdate = null;
  for (const d of [deviceA, deviceB]) d.removeItem('tradeiq_progress');
  setSyncUser(USER);
});

describe('pushToCloud', () => {
  it("does not erase another device's progress from the cloud", async () => {
    on(deviceB); setProgress(deviceB, ['t2']); await pushToCloud();
    on(deviceA); setProgress(deviceA, ['t1']); await pushToCloud();
    expect(db.row.progress.courses.ifrs.completed_topics.sort()).toEqual(['t1', 't2']);
  });

  it('redoes the merge when another device writes between read and write', async () => {
    on(deviceA); setProgress(deviceA, ['t1']); await pushToCloud();
    setProgress(deviceA, ['t1', 't3']);
    // B lands a write after A has read the row but before A's update.
    db.beforeUpdate = () => {
      db.row = {
        ...db.row,
        progress: { courses: { ifrs: { completed_topics: ['t1', 't2'] } } },
        updated_at: '2099-01-01T00:00:00.000Z',
      };
    };
    await pushToCloud();
    expect(db.row.progress.courses.ifrs.completed_topics.sort()).toEqual(['t1', 't2', 't3']);
  });

  it('does not write when the cloud already holds the merge', async () => {
    on(deviceA); setProgress(deviceA, ['t1']); await pushToCloud();
    const writes = db.writes;
    await pushToCloud();
    expect(db.writes).toBe(writes);
  });
});

describe('syncOnLogin', () => {
  it('seeds an empty cloud row', async () => {
    on(deviceA); setProgress(deviceA, ['t1']);
    expect(await syncOnLogin(USER)).toBe('seeded');
    expect(db.row.progress.courses.ifrs.completed_topics).toEqual(['t1']);
  });

  it("pulls the other device's progress down and asks for a reload", async () => {
    on(deviceB); setProgress(deviceB, ['t2']); await pushToCloud();
    on(deviceA); setProgress(deviceA, ['t1']);
    expect(await syncOnLogin(USER)).toBe('merged-changed');
    expect(readProgress(deviceA).courses.ifrs.completed_topics.sort()).toEqual(['t1', 't2']);
  });

  it('reports no change when only key order differs (no spurious reload)', async () => {
    on(deviceA); setProgress(deviceA, ['t1']); await pushToCloud();
    expect(await syncOnLogin(USER)).toBe('merged-same');
  });
});
