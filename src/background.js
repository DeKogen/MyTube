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
  if (!msg || msg.type !== 'speed') return false;
  measureSpeed(msg.probe || {}).then(
    (mbps) => reply({ mbps }),
    () => reply({ error: true })
  );
  return true;
});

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
