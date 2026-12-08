// Service worker: settings init, element-picker hotkey, speed probe, SponsorBlock requests.

importScripts('registry.js', 'settings.js', 'appearance-registration.js', 'history.js', 'review-history.js', 'sync.js', 'vision.js', 'ai.js', 'replay-frame.js', 'replay-cache.js');

chrome.runtime.onInstalled.addListener(async () => {
  const s = await mytubeLoad();
  await mytubeSave(s);
  scheduleSync(s);
  await Promise.all([syncAppearanceRegistration(), initHiddenReview()]);
});
chrome.runtime.onStartup.addListener(async () => {
  const s = await mytubeLoad();
  scheduleSync(s);
  await Promise.all([syncAppearanceRegistration(), syncNow('startup')]);
});

// Self-update for the unpacked install: every 15 minutes re-read manifest.json from disk
// and reload the extension when the version differs (files are pulled by tools/pull.vbs).
chrome.alarms.create('update-check', { periodInMinutes: 15 });
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'sync' || alarm.name === 'sync-soon') { syncNow(alarm.name === 'sync' ? 'timer' : 'change'); return; }
  if (alarm.name !== 'update-check') return;
  try {
    const res = await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' });
    const m = await res.json();
    if (m && m.version && m.version !== chrome.runtime.getManifest().version) chrome.runtime.reload();
  } catch (e) {
    /* ignore */
  }
});

chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== 'pick-element') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'startPicker' });
  } catch (e) {
    /* not a YouTube tab */
  }
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg) return false;
  if (msg.type === 'mytube-sync-appearance' && sender.id === chrome.runtime.id &&
    ['options/options.html', 'popup/popup.html'].some(path => sender.url?.split(/[?#]/)[0] === chrome.runtime.getURL(path))) {
    syncAppearanceRegistration(msg.grayscale).then(() => reply({ok:true}), error => reply({ok:false, error:error.message}));
    return true;
  }
  const feed = sender.id === chrome.runtime.id ? mytubeSenderPage(sender) : null;
  const review = sender.id === chrome.runtime.id && sender.url?.split(/[?#]/)[0] === chrome.runtime.getURL('review/review.html');
  if (msg.type === 'mytube-replay-frame' && (feed?.pathname === '/' || review) &&
      typeof msg.id === 'string' && /^[\w-]{11}$/.test(msg.id)) {
    if (review && msg.key) {
      MYTUBE_FRAME_CACHE.exact(msg.id, msg.key).then(reply, () => reply(null));
    } else {
      mytubeLoad().then(s => s.enabled && s.toggles['replay-frames'] && !s.toggles['home-feed']
        ? MYTUBE_FRAME_CACHE.get(msg.id, msg.width, msg.cachedOnly === true) : null).then(reply, () => reply(null));
    }
    return true;
  }
  if (feed && msg.type === 'mytube-open-review') {
    chrome.tabs.create({ url: chrome.runtime.getURL('review/review.html') }).then(() => reply({ok:true}), () => reply({ok:false}));
    return true;
  }
  if (feed && msg.type === 'mytube-record-hidden' && Array.isArray(msg.items)) {
    recordHiddenReview(msg.items.slice(0, 150)).then(reply, () => reply({ok:false}));
    return true;
  }
  if (review && msg.type === 'mytube-review-init') {
    initHiddenReview().then(reply, () => reply({ok:false}));
    return true;
  }
  if (msg.type === 'mytube-review-correct' && (review || (feed && mytubeFeedRoute(feed.pathname)
    && ['similar','undo'].includes(msg.mode)))) {
    correctHiddenThumbnail(msg, !!feed).then(reply, e => reply({ok:false, error:e.message}));
    return true;
  }
  if (msg.type === 'remove-preview-rule' && sender.id === chrome.runtime.id
    && sender.url?.split(/[?#]/)[0] === chrome.runtime.getURL('options/options.html')) {
    removePreviewRule(msg.rule).then(reply, e => reply({ ok: false, error: e.message }));
    return true;
  }
  if (msg.type === 'history-change' && sender.id === chrome.runtime.id && sender.frameId === 0
    && sender.url?.startsWith('https://www.youtube.com/')) {
    recordHistoryChange(msg.change).then(reply, e => reply({ ok: false, error: e.message }));
    return true;
  }
  if (msg.type === 'history-clear' && sender.url?.split(/[?#]/)[0] === chrome.runtime.getURL('options/options.html')) {
    withHistoryWrite(() => withReviewWrite(() => chrome.storage.local.set({ history: [], mytubeHiddenReview: [],
      mytubeReviewMigrated: true, mytubeHasHiddenReview: false }))).then(() => reply({ ok: true }), () => reply({ ok: false }));
    return true;
  }
  if (msg.type === 'speed') {
    measureSpeed(msg.probe || {}).then(
      (mbps) => reply({ mbps }),
      () => reply({ error: true })
    );
    return true;
  }
  if (msg.type === 'sb') {
    fetchSegments(msg.videoID, msg.cfg || {}).then(
      (segments) => reply({ segments }),
      () => reply({ error: true })
    );
    return true;
  }
  if (msg.type === 'log') { addEvents(msg.events || []).then(() => reply({ ok: true }), () => reply({ error: true })); return true; }
  if (msg.type === 'video') { putVideo(msg.video).then(() => reply({ ok: true }), () => reply({ error: true })); return true; }
  if (msg.type === 'dataset-stats') { datasetStats().then(reply, () => reply({ error: true })); return true; }
  if (msg.type === 'dataset-export') { datasetExport().then(reply, () => reply({ error: true })); return true; }
  if (msg.type === 'dataset-clear') { datasetClear().then(() => reply({ ok: true }), () => reply({ error: true })); return true; }
  if (msg.type === 'sync-now') { syncNow('manual').then(reply, (e) => reply({ ok: false, error: String(e) })); return true; }
  if (msg.type === 'sync-connect') { syncConnect(msg.token).then(reply, (e) => reply({ ok: false, error: e && e.message ? e.message : String(e) })); return true; }
  if (msg.type === 'sync-disconnect') { syncDisconnect().then(() => reply({ ok: true }), (e) => reply({ ok: false, error: String(e) })); return true; }
  return false;
});

// ---------- dataset (IndexedDB) ----------
const DATASET_MAX = 200000;   // events kept; oldest are trimmed beyond this
let dbPromise = null;

function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open('mytube-data', 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        const ev = d.createObjectStore('events', { keyPath: 'id', autoIncrement: true });
        ev.createIndex('ts', 'ts');
        ev.createIndex('type', 'type');
        d.createObjectStore('videos', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { dbPromise = null; reject(req.error); };
    });
  }
  return dbPromise;
}

function request(r) {
  return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
}

async function addEvents(events) {
  if (!events.length) return;
  const d = await db();
  const t = d.transaction('events', 'readwrite');
  const s = t.objectStore('events');
  for (const e of events) if (e && typeof e === 'object' && e.type) s.add(e);
  await new Promise((res, rej) => { t.oncomplete = res; t.onerror = () => rej(t.error); });
  const n = await request(d.transaction('events').objectStore('events').count());
  if (n > DATASET_MAX) await trimEvents(d, n - DATASET_MAX + 10000);
}

function trimEvents(d, n) {
  return new Promise((resolve, reject) => {
    const t = d.transaction('events', 'readwrite');
    const cur = t.objectStore('events').index('ts').openCursor();
    let left = n;
    cur.onsuccess = () => {
      const c = cur.result;
      if (!c || left-- <= 0) return;
      c.delete();
      c.continue();
    };
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
  });
}

async function putVideo(v) {
  if (!v || !v.id) return;
  const d = await db();
  const t = d.transaction('videos', 'readwrite');
  const s = t.objectStore('videos');
  const prev = await request(s.get(v.id));
  s.put({ ...(prev || {}), ...v, updatedAt: Date.now() });
  await new Promise((res, rej) => { t.oncomplete = res; t.onerror = () => rej(t.error); });
}

async function datasetStats() {
  const d = await db();
  const events = await request(d.transaction('events').objectStore('events').getAll());
  const videos = await request(d.transaction('videos').objectStore('videos').count());
  const byType = {};
  for (const e of events) byType[e.type] = (byType[e.type] || 0) + 1;
  return { events: events.length, videos, byType, oldest: events.length ? events[0].ts : null, newest: events.length ? events[events.length - 1].ts : null };
}

async function datasetExport() {
  const d = await db();
  const events = await request(d.transaction('events').objectStore('events').getAll());
  const videos = await request(d.transaction('videos').objectStore('videos').getAll());
  return { events, videos };
}

async function datasetClear() {
  const d = await db();
  const t = d.transaction(['events', 'videos'], 'readwrite');
  t.objectStore('events').clear();
  t.objectStore('videos').clear();
  await new Promise((res, rej) => { t.oncomplete = res; t.onerror = () => rej(t.error); });
}

// SponsorBlock: query by the first 4 hex chars of SHA-256(videoID) so the server cannot tell
// which video is being watched. Cached in session storage for an hour.
async function fetchSegments(videoID, cfg) {
  if (!/^[\w-]{6,}$/.test(videoID || '')) return [];
  const cats = Object.keys(cfg.categories || {}).filter((c) => cfg.categories[c] && cfg.categories[c] !== 'off');
  if (!cats.length) return [];
  const key = 'sb:' + videoID + ':' + cats.join(',');
  const cached = (await chrome.storage.session.get(key))[key];
  if (cached && Date.now() - cached.at < 3600000) return cached.segments;

  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(videoID));
  const prefix = [...new Uint8Array(hash)].slice(0, 2).map((b) => b.toString(16).padStart(2, '0')).join('');
  const server = (cfg.server || 'https://sponsor.ajay.app').replace(/\/+$/, '');
  const url = `${server}/api/skipSegments/${prefix}?categories=${encodeURIComponent(JSON.stringify(cats))}` +
    `&actionTypes=${encodeURIComponent(JSON.stringify(['skip', 'mute']))}`;
  const res = await fetch(url);
  let segments = [];
  if (res.status !== 404) {
    if (!res.ok) throw new Error('sb ' + res.status);
    const list = await res.json();
    const v = Array.isArray(list) ? list.find((x) => x && x.videoID === videoID) : null;
    segments = ((v && v.segments) || [])
      .filter((s) => Array.isArray(s.segment) && s.segment.length === 2 && s.segment[1] > s.segment[0])
      .map((s) => ({
        uuid: String(s.UUID || ''),
        start: Number(s.segment[0]),
        end: Number(s.segment[1]),
        category: String(s.category || ''),
        action: s.actionType === 'mute' ? 'mute' : 'skip',
        duration: Number(s.videoDuration) || 0,
      }))
      .sort((a, b) => a.start - b.start);
  }
  await chrome.storage.session.set({ [key]: { segments, at: Date.now() } });
  return segments;
}

async function measureSpeed(probe) {
  const ttl = (Number(probe.ttlMinutes) > 0 ? Number(probe.ttlMinutes) : 10) * 60000;
  const cached = (await chrome.storage.session.get('speed')).speed;
  if (cached && Date.now() - cached.at < ttl && cached.url === probe.url) return cached.mbps;

  const url = probe.url || 'https://speed.cloudflare.com/__down?bytes=3000000';
  const t0 = performance.now();
  const res = await fetch(url, { cache: 'no-store' });
  const buf = await res.arrayBuffer();
  const sec = Math.max((performance.now() - t0) / 1000, 0.05);
  const mbps = Math.round(((buf.byteLength * 8) / 1e6 / sec) * 10) / 10;
  await chrome.storage.session.set({ speed: { mbps, at: Date.now(), url } });
  return mbps;
}
