// Фоновый service worker: инициализация настроек, горячая клавиша «выбрать элемент»,
// замер скорости для правил качества.

importScripts('registry.js', 'settings.js');

chrome.runtime.onInstalled.addListener(async () => {
  const s = await mytubeLoad();
  await mytubeSave(s);
});

chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== 'pick-element') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'startPicker' });
  } catch (e) {
    /* не вкладка YouTube */
  }
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg) return false;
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
  return false;
});

// SponsorBlock: запрос по первым 4 символам SHA-256 от ID видео — сервер не узнаёт, какое именно видео
// смотрят. Ответ кэшируется в session storage на час.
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
