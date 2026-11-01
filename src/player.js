// Работает в контексте страницы (world: MAIN) — имеет доступ к API плеера YouTube.
// Получает правила качества от content.js через postMessage и применяет их.

(() => {
  if (window.__mytubePlayerLoaded) return;
  window.__mytubePlayerLoaded = true;

  const HEIGHT = {
    tiny: 144, small: 240, medium: 360, large: 480, hd720: 720,
    hd1080: 1080, hd1440: 1440, hd2160: 2160, hd2880: 2880, highres: 4320,
  };

  let cfg = null;                 // settings.quality
  let speed = { mbps: null, at: 0 };
  let speedRequested = 0;
  let lastKey = '';
  let retries = 0;
  let manualVideo = '';           // видео, для которого качество выбрали вручную в меню плеера
  let resizeTimer = 0;
  let applyTimer = 0;

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'mytube') return;
    if (e.data.type === 'settings') {
      cfg = e.data.quality;
      lastKey = '';
      schedule(50);
    } else if (e.data.type === 'speed') {
      speed = { mbps: e.data.mbps, at: Date.now() };
      lastKey = '';
      schedule(50);
    }
  });
  window.postMessage({ source: 'mytube-player', type: 'ready' }, '*');

  const player = () => document.getElementById('movie_player');

  function available(p) {
    let levels = [];
    try { levels = p.getAvailableQualityLevels() || []; } catch (e) { return []; }
    return levels.filter((q) => HEIGHT[q]).sort((a, b) => HEIGHT[b] - HEIGHT[a]);
  }

  function usesKey(key) {
    return !!(cfg && cfg.rules || []).some((r) => r.enabled && (r.when || []).some((w) => w.key === key));
  }

  function context(p, avail) {
    const rect = p.getBoundingClientRect();
    const c = navigator.connection || {};
    let vd = {};
    try { vd = p.getVideoData() || {}; } catch (e) { /* нет данных */ }
    return {
      playerWidth: Math.round(rect.width),
      playerHeight: Math.round(rect.height),
      dpr: window.devicePixelRatio || 1,
      windowWidth: window.innerWidth,
      windowHeight: window.innerHeight,
      screenWidth: screen.width,
      screenHeight: screen.height,
      fullscreen: !!document.fullscreenElement,
      theater: !!document.querySelector('ytd-watch-flexy[theater]'),
      pip: !!document.pictureInPictureElement,
      downlink: typeof c.downlink === 'number' ? c.downlink : null,
      effectiveType: c.effectiveType || null,
      saveData: !!c.saveData,
      speedMbps: speed.mbps,
      hour: new Date().getHours(),
      live: !!vd.isLive,
      maxAvailable: avail.length ? HEIGHT[avail[0]] : null,
    };
  }

  function cmp(actual, op, raw) {
    if (actual === null || actual === undefined) return false;
    let v = raw;
    if (typeof actual === 'boolean') {
      v = raw === true || raw === 1 || String(raw).trim().toLowerCase() === 'true' || String(raw) === '1';
    } else if (typeof actual === 'number') {
      v = Number(raw);
      if (Number.isNaN(v)) return false;
    } else {
      v = String(raw);
    }
    switch (op) {
      case '<': return actual < v;
      case '<=': return actual <= v;
      case '>': return actual > v;
      case '>=': return actual >= v;
      case '=': return actual === v;
      case '!=': return actual !== v;
      default: return false;
    }
  }

  // Выбирает уровень из доступных под целевое значение.
  function pick(target, c, avail) {
    if (!avail.length) return null;
    if (target === 'auto') return 'auto';
    if (target === 'max') return avail[0];
    if (target === 'fit') {
      const need = c.playerHeight * c.dpr;
      const fitting = avail.filter((q) => HEIGHT[q] >= need);
      return fitting.length ? fitting[fitting.length - 1] : avail[0];
    }
    const wantH = HEIGHT[target];
    if (!wantH) return null;
    const le = avail.filter((q) => HEIGHT[q] <= wantH);
    return le.length ? le[0] : avail[avail.length - 1];
  }

  function currentVideoId(p) {
    try { return (p || player()).getVideoData().video_id || ''; } catch (e) { return ''; }
  }

  function apply() {
    if (!cfg || !cfg.enabled) return;
    const p = player();
    if (!p || typeof p.setPlaybackQualityRange !== 'function') return;
    if (cfg.respectManual !== false && manualVideo && manualVideo === currentVideoId(p)) return;
    const avail = available(p);
    if (!avail.length) return;

    if (cfg.probe && cfg.probe.enabled && usesKey('speedMbps')) {
      const ttl = (cfg.probe.ttlMinutes || 10) * 60000;
      if (Date.now() - speed.at > ttl && Date.now() - speedRequested > 30000) {
        speedRequested = Date.now();
        window.postMessage({ source: 'mytube-player', type: 'need-speed' }, '*');
      }
    }

    const c = context(p, avail);
    let target = cfg.fallback || 'hd1080';
    let ruleName = 'по умолчанию';
    for (const r of cfg.rules || []) {
      if (!r.enabled) continue;
      const when = r.when || [];
      if (when.every((w) => cmp(c[w.key], w.op, w.value))) {
        target = r.quality;
        ruleName = r.name || '(без имени)';
        break;
      }
    }

    const q = pick(target, c, avail);
    if (!q) return;
    const vid = currentVideoId(p);
    const key = vid + '|' + q;
    if (key === lastKey) return;
    lastKey = key;
    retries = 0;

    try {
      if (q === 'auto') {
        p.setPlaybackQualityRange('tiny', 'highres');
      } else {
        p.setPlaybackQualityRange(q, q);
        if (typeof p.setPlaybackQuality === 'function') p.setPlaybackQuality(q);
      }
    } catch (e) {
      return;
    }

    const info = { rule: ruleName, target, applied: q, context: c, at: Date.now() };
    window.__mytubeLastQuality = info;
    window.postMessage({ source: 'mytube-player', type: 'applied', info }, '*');
  }

  function schedule(ms) {
    clearTimeout(applyTimer);
    applyTimer = setTimeout(apply, ms);
  }

  function hook() {
    const p = player();
    if (!p) return false;
    if (p.__mytubeHooked) return true;
    p.__mytubeHooked = true;
    try {
      p.addEventListener('onStateChange', (state) => {
        if (state === 1 || state === 3) schedule(200);
      });
    } catch (e) { /* старый API */ }
    try {
      // Если YouTube сам сбросил качество — пробуем вернуть, но не бесконечно.
      p.addEventListener('onPlaybackQualityChange', (q) => {
        const applied = lastKey.split('|')[1];
        if (!applied || applied === 'auto' || q === applied) return;
        if (retries++ < 3) {
          lastKey = '';
          schedule(800);
        }
      });
    } catch (e) { /* старый API */ }
    return true;
  }

  function onNavigate() {
    let n = 0;
    const t = setInterval(() => {
      if (hook() || ++n > 60) clearInterval(t);
    }, 250);
    lastKey = '';
    setTimeout(apply, 300);
    setTimeout(apply, 1500);
    setTimeout(apply, 4000);
  }

  // Ручной выбор в меню плеера (шестерёнка → Качество): до смены видео правила не вмешиваются.
  document.addEventListener('click', (e) => {
    const item = e.target && e.target.closest && e.target.closest('.ytp-quality-menu .ytp-menuitem');
    if (!item) return;
    manualVideo = currentVideoId();
    if (!manualVideo) return;
    const info = { rule: 'выбрано вручную в плеере', target: 'manual', applied: 'manual',
      context: (window.__mytubeLastQuality && window.__mytubeLastQuality.context) || {}, at: Date.now() };
    window.__mytubeLastQuality = info;
    window.postMessage({ source: 'mytube-player', type: 'applied', info }, '*');
  }, true);

  document.addEventListener('yt-navigate-finish', onNavigate);
  document.addEventListener('yt-page-data-updated', () => schedule(300));
  if (document.readyState !== 'loading') onNavigate();
  else document.addEventListener('DOMContentLoaded', onNavigate);

  window.addEventListener('resize', () => {
    if (!cfg || !cfg.reapplyOnResize) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(apply, 400);
  });
  document.addEventListener('fullscreenchange', () => schedule(300));

  // ---------- учёт просмотра для рекомендаций ----------
  // Раз в секунду смотрим, идёт ли воспроизведение, и копим реально просмотренные секунды
  // (перемотка не считается). Раз в 30 с и при уходе со страницы отдаём накопленное content.js.
  let track = { id: '', lastT: null, acc: 0, title: '', author: '', duration: 0 };

  function flushWatch(sync) {
    if (track.id && track.acc >= 1) {
      const rec = {
        id: track.id, title: track.title, author: track.author,
        duration: track.duration, watched: Math.round(track.acc),
      };
      if (sync) document.dispatchEvent(new CustomEvent('mytube-watch', { detail: JSON.stringify(rec) }));
      else window.postMessage({ source: 'mytube-player', type: 'watch', rec }, '*');
    }
    track.acc = 0;
  }

  function tickWatch() {
    const p = player();
    if (!p || typeof p.getPlayerState !== 'function') {
      if (track.id) { flushWatch(); track.id = ''; }
      return;
    }
    let vd = {};
    try { vd = p.getVideoData() || {}; } catch (e) { /* нет данных */ }
    const id = vd.video_id || '';
    if (id !== track.id) {
      flushWatch();
      track = { id, lastT: null, acc: 0, title: vd.title || '', author: vd.author || '', duration: 0 };
    }
    if (!id) return;
    if (!track.title && vd.title) track.title = vd.title;
    if (!track.author && vd.author) track.author = vd.author;
    try { const d = p.getDuration(); if (d > 0 && d < 1e7) track.duration = Math.round(d); } catch (e) { /* нет данных */ }
    let state = -1;
    let t = null;
    try { state = p.getPlayerState(); t = p.getCurrentTime(); } catch (e) { /* нет данных */ }
    if (state === 1 && typeof t === 'number') {
      if (track.lastT !== null) {
        const dt = t - track.lastT;
        if (dt > 0 && dt < 3) track.acc += dt;
      }
      track.lastT = t;
    } else {
      track.lastT = null;
    }
  }

  setInterval(tickWatch, 1000);
  setInterval(() => flushWatch(), 30000);
  document.addEventListener('yt-navigate-start', () => flushWatch());
  window.addEventListener('pagehide', () => flushWatch(true));
})();
