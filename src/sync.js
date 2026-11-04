// Sync between machines through a private GitHub gist (background only, importScripts).
// What travels: watch history with votes, reasons and tags, and the settings (channel boosts
// live there). The dataset (IndexedDB) stays local, it is too big and is exported per machine.
//
// Merge rules: history by video id, the newer entry wins but never erases a vote or tags the
// older one had; watched seconds are the max. Settings: newer savedAt wins when "also sync
// settings" is on, channels are always a union (same key: from the newer settings). The sync
// block itself (token, gist id) is per machine and never taken from the remote.

const SYNC_FILE = 'mytube-sync.json';
const SYNC_API = 'https://api.github.com';
const SYNC_HISTORY_MAX = 3000;

let syncRunning = null;
let syncSelfWrite = 0;   // when the sync itself wrote storage; its own change event is ignored

function gh(token, path, init) {
  const headers = {
    Authorization: 'Bearer ' + token,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (init && init.body) headers['Content-Type'] = 'application/json';
  return fetch(SYNC_API + path, { ...(init || {}), headers });
}

async function syncLocal() {
  const d = await chrome.storage.local.get(['settings', 'syncToken', 'history']);
  return {
    s: mytubeMerge(d.settings),
    token: typeof d.syncToken === 'string' ? d.syncToken.trim() : '',
    history: Array.isArray(d.history) ? d.history : [],
  };
}

function syncPayload(s, history) {
  return { app: 'mytube-sync', v: 1, savedAt: Date.now(), history, settings: s };
}

// Canonical JSON: sorted keys, so two machines that built the same data in a different
// order compare equal. savedAt stamps are dropped, they change on every save.
function canon(v, drop) {
  if (Array.isArray(v)) return '[' + v.map((x) => canon(x, drop)).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).filter((k) => !(drop && k === 'savedAt')).sort()
      .map((k) => JSON.stringify(k) + ':' + canon(v[k], drop)).join(',') + '}';
  }
  return JSON.stringify(v === undefined ? null : v);
}
const same = (a, b) => canon(a, true) === canon(b, true);

function has(v) { return Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && v !== ''; }

function mergeHistory(a, b) {
  const by = new Map();
  const put = (h) => {
    if (!h || typeof h !== 'object' || !h.id) return;
    const o = by.get(h.id);
    if (!o) { by.set(h.id, { ...h }); return; }
    const [n, old] = (h.at || 0) >= (o.at || 0) ? [h, o] : [o, h];
    const m = { ...old, ...n };
    m.watched = Math.max(Number(old.watched) || 0, Number(n.watched) || 0);
    m.duration = Math.max(Number(old.duration) || 0, Number(n.duration) || 0);
    m.at = Math.max(old.at || 0, n.at || 0);
    for (const k of ['title', 'author', 'key']) if (!m[k] && old[k]) m[k] = old[k];
    // judgements: the newer entry wins when it has one; an empty newer entry does not erase the older
    for (const k of ['vote', 'why', 'tags', 'verdict']) {
      if (has(n[k])) m[k] = n[k];
      else if (has(old[k])) m[k] = old[k];
      else delete m[k];
    }
    by.set(h.id, m);
  };
  a.forEach(put);
  b.forEach(put);
  const out = [...by.values()].sort((x, y) => (x.at || 0) - (y.at || 0));
  return out.length > SYNC_HISTORY_MAX ? out.slice(out.length - SYNC_HISTORY_MAX) : out;
}

function mergeSettings(local, remoteRaw, includeSettings) {
  if (!remoteRaw || typeof remoteRaw !== 'object' || !remoteRaw.toggles) return local;
  const remote = mytubeMerge(remoteRaw);
  const remoteNewer = (remote.savedAt || 0) > (local.savedAt || 0);
  const base = includeSettings && remoteNewer ? remote : local;
  const out = JSON.parse(JSON.stringify(base));
  const newer = remoteNewer ? remote : local;
  const older = remoteNewer ? local : remote;
  out.recs.channels = { ...older.recs.channels, ...newer.recs.channels };
  out.sync = JSON.parse(JSON.stringify(local.sync));
  out.savedAt = Math.max(local.savedAt || 0, remote.savedAt || 0);
  return out;
}

function mergePayload(local, remote, includeSettings) {
  const history = mergeHistory(Array.isArray(remote.history) ? remote.history : [], local.history);
  const settings = mergeSettings(local.settings, remote.settings, includeSettings);
  return { app: 'mytube-sync', v: 1, savedAt: Date.now(), history, settings };
}

async function syncStatus(st) {
  const prev = (await chrome.storage.local.get('syncStatus')).syncStatus || {};
  const status = { ...prev, ...st, checkedAt: Date.now() };
  if (st.ok) { status.error = ''; status.at = Date.now(); }
  syncSelfWrite = Date.now();
  await chrome.storage.local.set({ syncStatus: status });
  return status;
}

async function readGist(token, id) {
  const res = await gh(token, '/gists/' + encodeURIComponent(id));
  if (res.status === 404) throw new Error('Gist not found. Connect again.');
  if (res.status === 401) throw new Error('GitHub rejected the token (401).');
  if (!res.ok) throw new Error('GitHub answered ' + res.status + '.');
  const g = await res.json();
  const f = g.files && g.files[SYNC_FILE];
  if (!f) return null;
  let text = f.content;
  if (f.truncated && f.raw_url) text = await (await fetch(f.raw_url, { cache: 'no-store' })).text();
  try {
    const obj = JSON.parse(text);
    return obj && obj.app === 'mytube-sync' ? obj : null;
  } catch (e) {
    return null;
  }
}

async function writeGist(token, id, payload) {
  const body = { files: { [SYNC_FILE]: { content: JSON.stringify(payload) } } };
  const res = await gh(token, '/gists/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify(body) });
  if (!res.ok) throw new Error('Could not write the gist (' + res.status + ').');
}

function syncNow(reason) {
  if (syncRunning) return syncRunning;
  syncRunning = doSync(reason).finally(() => { syncRunning = null; });
  return syncRunning;
}

async function doSync(reason) {
  const { s, token, history } = await syncLocal();
  if (!s.sync.enabled || !token || !s.sync.gistId) {
    return syncStatus({ ok: false, skipped: true, error: !s.sync.enabled ? '' : !token ? 'No token saved.' : 'Not connected.' });
  }
  try {
    const remote = await readGist(token, s.sync.gistId);
    const local = syncPayload(s, history);
    const merged = remote ? mergePayload(local, remote, s.sync.includeSettings) : local;
    let pulled = false;
    let pushed = false;
    if (!same(merged.history, history) || !same(merged.settings, s)) {
      syncSelfWrite = Date.now();
      await chrome.storage.local.set({ history: merged.history, settings: merged.settings });
      pulled = true;
    }
    if (!remote || !same(merged, remote)) {
      await writeGist(token, s.sync.gistId, merged);
      pushed = true;
    }
    return syncStatus({ ok: true, reason, pulled, pushed, entries: merged.history.length });
  } catch (e) {
    return syncStatus({ ok: false, reason, error: e && e.message ? e.message : String(e) });
  }
}

// First machine: creates the gist. Any other machine with the same token: finds it.
async function syncConnect(tokenRaw) {
  const token = String(tokenRaw || '').trim();
  if (!token) throw new Error('Paste a token first.');
  const res = await gh(token, '/gists?per_page=100');
  if (res.status === 401) throw new Error('GitHub rejected the token (401).');
  if (res.status === 403) throw new Error('The token has no gist permission (403).');
  if (!res.ok) throw new Error('GitHub answered ' + res.status + '.');
  const list = await res.json();
  let g = Array.isArray(list) ? list.find((x) => x && x.files && x.files[SYNC_FILE]) : null;
  const { s, history } = await syncLocal();
  if (!g) {
    const body = {
      description: 'MyTube sync: watch history, votes, tags, settings',
      public: false,
      files: { [SYNC_FILE]: { content: JSON.stringify(syncPayload(s, history)) } },
    };
    const c = await gh(token, '/gists', { method: 'POST', body: JSON.stringify(body) });
    if (!c.ok) throw new Error('Could not create the gist (' + c.status + ').');
    g = await c.json();
  }
  s.sync.gistId = g.id;
  s.sync.enabled = true;
  syncSelfWrite = Date.now();
  await chrome.storage.local.set({ syncToken: token, settings: s });
  scheduleSync(s);
  return syncNow('connect');
}

async function syncDisconnect() {
  const { s } = await syncLocal();
  s.sync.enabled = false;
  s.sync.gistId = '';
  syncSelfWrite = Date.now();
  await chrome.storage.local.set({ settings: s, syncToken: '', syncStatus: {} });
  chrome.alarms.clear('sync');
  chrome.alarms.clear('sync-soon');
}

function scheduleSync(s) {
  if (!s || !s.sync || !s.sync.enabled) { chrome.alarms.clear('sync'); return; }
  chrome.alarms.create('sync', { periodInMinutes: Math.max(1, Number(s.sync.intervalMinutes) || 10) });
}

// Local changes to history or settings push half a minute later (one alarm, re-armed on each change).
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !(changes.history || changes.settings)) return;
  if (Date.now() - syncSelfWrite < 3000) return;
  if (changes.settings && changes.settings.newValue) scheduleSync(changes.settings.newValue);
  chrome.alarms.create('sync-soon', { delayInMinutes: 0.5 });
});
