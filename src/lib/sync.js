// Local-first cloud sync with CONFLICT-FREE MERGE.
//
// Old behaviour was last-write-wins on a single timestamp, which could let a
// stale/empty device overwrite good progress — and a deploy (which forces a
// reload) kept re-triggering that. Now every sync MERGES cloud + local so the
// result is the union: progress can only ever grow, never be lost, regardless
// of deploys, device order, or clock skew.
//
// That includes WRITES. A push used to upsert this device's snapshot over the
// cloud row, which erased whatever other devices had pushed since this one last
// pulled — so the cloud copy was effectively last-writer-wins and the merge
// only helped on reload. Every write is now read → merge → compare-and-swap:
// the update only lands if the row's updated_at is still the value that was
// read, otherwise another device wrote in between and the merge is redone.

import { supabase } from '@/lib/supabaseClient';
import { mergeSnapshots } from '@/lib/mergeProgress';

const KEYS = {
  progress: 'tradeiq_progress',
  srs_cards: 'tradeiq_srs_cards',
  notes: 'tradeiq_lesson_notes',
  custom_courses: 'tradeiq_custom_courses',
};
const COLUMNS = Object.keys(KEYS);
const DEVICE_KEY = 'tradeiq_device_id';
const MAX_ATTEMPTS = 4;

let pushTimer = null;
let currentUserId = null;
// Writes from this tab are serialised: two overlapping read-merge-write cycles
// would each pass their own compare-and-swap check in turn, but only by burning
// retries against each other.
let queue = Promise.resolve();

function readJSON(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function writeJSON(key, value) {
  if (value == null) return;
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
}

// Stable random id for this browser, used to key this device's XP ledger entry
// (see mergeXp). Not tied to the account and never sent anywhere on its own.
export function getDeviceId() {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = (globalThis.crypto?.randomUUID?.() || `d_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return 'unknown-device';
  }
}

function readLocal() {
  const out = {};
  for (const col of COLUMNS) out[col] = readJSON(KEYS[col]);
  return out;
}

// Order-insensitive serialisation for equality checks only. Postgres jsonb
// reorders object keys, and the merge unions arrays in whichever order it meets
// them, so a plain JSON.stringify reports "changed" for identical data — which
// would mean a pointless cloud write, or a page reload, on every sync.
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).sort().join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort()
      .filter((k) => value[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

// The merge also fills in fields a snapshot may lack (an empty ledger, a
// default course field), so raw data never looks equal to merged data. Both
// sides are compared in merged form — merging a snapshot with itself changes
// nothing but that normalisation.
function sameSnapshot(x, y) {
  const nx = mergeSnapshots(x, x);
  const ny = mergeSnapshots(y, y);
  return COLUMNS.every((col) => canonical(nx[col] ?? null) === canonical(ny[col] ?? null));
}

export function setSyncUser(userId) {
  currentUserId = userId || null;
}

// Call after any local data write. Debounces a cloud push when signed in.
export function notifyDataChanged() {
  if (!currentUserId || !navigator.onLine) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { pushToCloud().catch(() => {}); }, 1200);
}

// Read the cloud row, merge it with this device's data, and write the merge back
// with a compare-and-swap on updated_at. Returns { cloud, merged } where `cloud`
// is the row as first read (null if there was none) and `merged` is what the
// cloud now holds. Throws if the database cannot be reached.
async function mergeIntoCloud(userId, { writeLocal }) {
  let firstCloud;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const { data: row, error } = await supabase
      .from('user_progress')
      .select('progress, srs_cards, notes, custom_courses, updated_at')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw error;
    if (attempt === 0) firstCloud = row || null;

    // Local is re-read on every attempt: a retry must not push a snapshot older
    // than what this device has written since.
    const local = readLocal();
    const merged = row ? mergeSnapshots(row, local) : local;
    if (writeLocal) for (const col of COLUMNS) writeJSON(KEYS[col], merged[col]);

    if (row && sameSnapshot(row, merged)) return { cloud: firstCloud, merged };

    const payload = { ...merged, updated_at: new Date().toISOString() };
    if (!row) {
      const { error: insertError } = await supabase
        .from('user_progress')
        .insert({ user_id: userId, ...payload });
      if (!insertError) return { cloud: firstCloud, merged };
      // 23505: another device created the row first — merge with it instead.
      if (insertError.code !== '23505') throw insertError;
      continue;
    }

    let update = supabase.from('user_progress').update(payload).eq('user_id', userId);
    update = row.updated_at == null ? update.is('updated_at', null) : update.eq('updated_at', row.updated_at);
    const { data: written, error: updateError } = await update.select('user_id');
    if (updateError) throw updateError;
    if (written && written.length > 0) return { cloud: firstCloud, merged };
    // Zero rows: updated_at moved since the read. Re-read and merge again.
  }
  throw new Error('sync: cloud row kept changing, gave up after retries');
}

function enqueue(task) {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

// Merge this device's data into the cloud row. Local storage is not touched:
// the React state holding progress would not see the change, and the next save
// would write its stale copy straight back. Pulling the merge down is
// syncOnLogin's job, which reloads when it changes anything.
export function pushToCloud() {
  const userId = currentUserId;
  if (!userId) return Promise.resolve();
  return enqueue(() => mergeIntoCloud(userId, { writeLocal: false }));
}

// Merge cloud into local (and push the union back). Returns:
//   'merged-changed' if local data changed as a result (caller should reload),
//   'merged-same'    if local was already a superset (no reload needed),
//   'seeded'         if there was no cloud row yet (local pushed up),
//   'none'           on error.
export async function syncOnLogin(userId) {
  setSyncUser(userId);
  const before = readLocal();
  let result;
  try {
    result = await enqueue(() => mergeIntoCloud(userId, { writeLocal: true }));
  } catch {
    return 'none';
  }
  if (!result.cloud) return 'seeded';
  return sameSnapshot(before, readLocal()) ? 'merged-same' : 'merged-changed';
}

// Best-effort flush when the tab hides or connectivity returns.
if (typeof window !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && currentUserId) {
      clearTimeout(pushTimer);
      pushToCloud().catch(() => {});
    }
  });
  window.addEventListener('online', () => {
    if (currentUserId) pushToCloud().catch(() => {});
  });
  window.addEventListener('pagehide', () => {
    if (currentUserId) { clearTimeout(pushTimer); pushToCloud().catch(() => {}); }
  });
}
