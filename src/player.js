// Runs in the page context (world: MAIN) with access to the YouTube player API.
// Receives settings from content.js via postMessage: quality rules, SponsorBlock, watch tracking.

(() => {
  if (window.__mytubePlayerLoaded) return;
  window.__mytubePlayerLoaded = true;

  // ---------- ads ----------
  // The way uBlock Origin does it: YouTube's own data carries the ad schedule (adPlacements,
  // adSlots, playerAds) and the feed ad cards (adSlotRenderer). They are stripped from the
  // network responses before YouTube's code reads them: fetch and XHR bodies of the innertube
  // endpoints, the inline ytInitialPlayerResponse / ytInitialData, and the "clean" fetch
  // YouTube tries to take from a fresh iframe. Nothing is blocked on the network.
  //
  // YouTube runs a set of probes on every watch page ("biscotti based detection") and reports
  // each result to the server, which then serves the "ad blockers violate" screen. What is
  // deliberately NOT done here, because the probes check exactly these things:
  //  - JSON.parse and Response.prototype.json are left alone: YouTube parses fixtures that
  //    contain adPlacements through them and compares the result with the original object;
  //  - a Request whose url getter was overridden on the instance to look like /youtubei/v1/player
  //    is read through the prototype getter, so the fixture it really carries stays intact;
  //  - no synthetic clicks on the skip button (isTrusted is checked), no seeking or fast-forward
  //    inside an ad (progress faster than wall-clock time is flagged);
  //  - nothing hides #player-ads, and no selector matches the probe elements YouTube appends
  //    to <body> to see whether a blocker hides them (see the ads-ui toggle in registry.js).
  // The player event "onAbnormalityDetected" is what turns a detection into the enforcement
  // screen; its listeners are registered inside Promise.then callbacks, and those callbacks
  // are dropped the way uBO's quick-fixes do it.
  // The flag is read synchronously from localStorage because settings arrive later than the
  // inline data; content.js keeps it in sync with the "ads-video" toggle.
  let adsOn = true;
  try { adsOn = localStorage.getItem('mytube-ads') !== '0'; } catch (e) { /* no storage */ }
  const AD_KEYS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams'];
  const AD_ITEMS = ['adSlotRenderer', 'promotedSparklesWebRenderer', 'displayAdRenderer', 'promotedVideoRenderer', 'inFeedAdLayoutRenderer',
    'brandVideoSingletonRenderer', 'brandVideoShelfRenderer', 'searchPyvRenderer', 'actionCompanionAdRenderer', 'companionSlotRenderer'];
  const AD_URL = /\/youtubei\/v1\/(player|next|browse|search|get_watch|resolve_url|reel\/)|\/(watch|playlist)\?/;
  const AD_TEXT = /"(adPlacements|adSlots|playerAds|adBreakHeartbeatParams|adSlotRenderer|promotedSparklesWebRenderer|displayAdRenderer)"/;
  let adsPruned = 0;

  function adItem(v) {
    if (!v || typeof v !== 'object') return false;
    for (const k of AD_ITEMS) if (k in v) return true;
    const c = v.richItemRenderer && v.richItemRenderer.content;
    if (c && typeof c === 'object') for (const k of AD_ITEMS) if (k in c) return true;
    const ep = v.engagementPanelSectionListRenderer;
    return !!(ep && ep.targetId === 'engagement-panel-ads');
  }

  // Removes the ad keys and ad items in place. The enforcement message itself
  // (auxiliaryUi.messageRenderers) is never touched: its presence is signed by the server.
  function prune(v, depth) {
    if (!adsOn || !v || typeof v !== 'object' || depth > 80) return v;
    if (Array.isArray(v)) {
      for (let i = v.length - 1; i >= 0; i--) {
        if (adItem(v[i])) { v.splice(i, 1); adsPruned++; } else prune(v[i], depth + 1);
      }
      return v;
    }
    for (const k of AD_KEYS) if (k in v) { delete v[k]; adsPruned++; }
    for (const k of Object.keys(v)) { const x = v[k]; if (x && typeof x === 'object') prune(x, depth + 1); }
    return v;
  }

  const origParse = JSON.parse;
  function pruneText(text) {
    if (!adsOn || typeof text !== 'string' || !AD_TEXT.test(text)) return text;
    try {
      const before = adsPruned;
      const o = origParse(text);
      prune(o, 0);
      return adsPruned > before ? JSON.stringify(o) : text;
    } catch (e) {
      return text;
    }
  }

  // The real URL of a fetch input. An instance-level url getter is ignored on purpose.
  const requestUrl = typeof Request === 'function' ? Object.getOwnPropertyDescriptor(Request.prototype, 'url') : null;
  function fetchUrl(input) {
    if (typeof input === 'string') return input;
    if (!input || typeof input !== 'object') return '';
    try { if (requestUrl && requestUrl.get && input instanceof Request) return String(requestUrl.get.call(input)); } catch (e) { /* other realm */ }
    try { return String(input.url !== undefined ? input.url : input); } catch (e) { return ''; }
  }

  const origFetch = window.fetch;
  function hookedFetch(input, init) {
    const p = origFetch.call(window, input, init);
    if (!adsOn || !AD_URL.test(fetchUrl(input))) return p;
    return p.then(async (res) => {
      try {
        if (!/json/.test(res.headers.get('content-type') || '')) return res;
        const text = await res.clone().text();
        const out = pruneText(text);
        if (out === text) return res;
        return new Response(out, { status: res.status, statusText: res.statusText, headers: res.headers });
      } catch (e) {
        return res;
      }
    });
  }
  window.fetch = hookedFetch;

  // XHR: the player reads responseText or response (json); both are pruned once per request.
  const xhrCache = new WeakMap();
  for (const prop of ['response', 'responseText']) {
    const desc = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, prop);
    if (!desc || !desc.get) continue;
    Object.defineProperty(XMLHttpRequest.prototype, prop, {
      configurable: true, enumerable: true,
      get() {
        const r = desc.get.call(this);
        if (!adsOn || !AD_URL.test(this.responseURL || '')) return r;
        if (r && typeof r === 'object') return prune(r, 0);
        if (typeof r !== 'string') return r;
        const c = xhrCache.get(this);
        if (c && c.raw === r) return c.out;
        const out = pruneText(r);
        xhrCache.set(this, { raw: r, out });
        return out;
      },
    });
  }

  // Inline data assigned by the page: var ytInitialPlayerResponse = {...}
  for (const name of ['ytInitialPlayerResponse', 'ytInitialData']) {
    let val = window[name];
    try {
      Object.defineProperty(window, name, { configurable: true, enumerable: true, get() { return val; }, set(v) { val = prune(v, 0); } });
    } catch (e) { /* not configurable */ }
  }

  // YouTube takes an unhooked fetch (and Request) from a freshly inserted iframe: give it ours.
  const origAppend = Node.prototype.appendChild;
  Node.prototype.appendChild = function (node) {
    const r = origAppend.call(this, node);
    if (adsOn && node && node.localName === 'iframe') {
      try {
        const w = node.contentWindow;
        if (w && w.fetch !== hookedFetch) { w.fetch = hookedFetch; w.Request = window.Request; }
      } catch (e) { /* cross-origin */ }
    }
    return r;
  };

  // The inline script that performs that iframe trick is neutralised before it runs (uBO: rmnt).
  new MutationObserver((muts) => {
    if (!adsOn) return;
    for (const m of muts) {
      for (const n of m.addedNodes) {
        const s = n.nodeType === 1 && n.localName === 'script' ? n : n.nodeType === 3 && n.parentNode && n.parentNode.localName === 'script' ? n.parentNode : null;
        if (s && !s.src && /window,"fetch"/.test(s.textContent || '')) { s.textContent = ''; s.type = 'text/plain'; }
      }
    }
  }).observe(document, { childList: true, subtree: true });

  // The callbacks that register the "onAbnormalityDetected" listeners are dropped (uBO).
  const origThen = Promise.prototype.then;
  const fnText = Function.prototype.toString;
  Promise.prototype.then = function (onOk, onErr) {
    if (adsOn && typeof onOk === 'function') {
      try { if (fnText.call(onOk).includes('onAbnormalityDetected')) onOk = function () {}; } catch (e) { /* exotic function */ }
    }
    return origThen.call(this, onOk, onErr);
  };

  // Fallback for an ad that still plays (pruning missed it): mute it, nothing else. Clicking
  // the skip button or seeking inside the ad is exactly what YouTube flags. Server-stitched
  // ads (SSAP) are skipped the way uBO does it, by seeking past the segment that stats for
  // nerds reports.
  let adMuted = null;
  function adTick() {
    if (!adsOn) return;
    const p = document.getElementById('movie_player');
    if (!p) return;
    const video = p.querySelector('video');
    const inAd = p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting');
    if (inAd && video) {
      if (adMuted === null) adMuted = video.muted;
      video.muted = true;
    } else if (!inAd && adMuted !== null) {
      if (video) video.muted = adMuted;
      adMuted = null;
    }
    try {
      const st = p.getStatsForNerds && p.getStatsForNerds();
      if (st && typeof st.debug_info === 'string' && st.debug_info.startsWith('SSAP, AD')) {
        const pr = p.getProgressState && p.getProgressState();
        if (pr && pr.duration > 0) p.seekTo(pr.duration);
      }
    } catch (e) { /* no API */ }
  }
  setInterval(adTick, 500);

  const HEIGHT = {
    tiny: 144, small: 240, medium: 360, large: 480, hd720: 720,
    hd1080: 1080, hd1440: 1440, hd2160: 2160, hd2880: 2880, highres: 4320,
  };

  let cfg = null;                 // settings.quality
  let speed = { mbps: null, at: 0 };
  let speedRequested = 0;
  let lastKey = '';
  let retries = 0;
  let manualVideo = '';           // video whose quality was picked manually in the player menu
  let resizeTimer = 0;
  let applyTimer = 0;

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'mytube') return;
    if (e.data.type === 'settings') {
      cfg = e.data.quality;
      if (typeof e.data.ads === 'boolean') adsOn = e.data.ads;
      lastKey = '';
      schedule(50);
      sbSetConfig(e.data.sponsorblock);
    } else if (e.data.type === 'sb') {
      sbSetSegments(e.data.videoID, e.data.segments);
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
    try { vd = p.getVideoData() || {}; } catch (e) { /* no data */ }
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

  // Picks an available level for the target.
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
    let ruleName = 'default';
    for (const r of cfg.rules || []) {
      if (!r.enabled) continue;
      const when = r.when || [];
      if (when.every((w) => cmp(c[w.key], w.op, w.value))) {
        target = r.quality;
        ruleName = r.name || '(unnamed)';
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
    } catch (e) { /* old API */ }
    try {
      // If YouTube resets the quality, re-apply a few times, not forever.
      p.addEventListener('onPlaybackQualityChange', (q) => {
        const applied = lastKey.split('|')[1];
        if (!applied || applied === 'auto' || q === applied) return;
        if (retries++ < 3) {
          lastKey = '';
          schedule(800);
        }
      });
    } catch (e) { /* old API */ }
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

  // Manual pick in the player menu (gear → Quality): rules stay out until the video changes.
  document.addEventListener('click', (e) => {
    const item = e.target && e.target.closest && e.target.closest('.ytp-quality-menu .ytp-menuitem');
    if (!item) return;
    manualVideo = currentVideoId();
    if (!manualVideo) return;
    const info = { rule: 'picked manually in the player', target: 'manual', applied: 'manual',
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

  // ---------- watch tracking for recommendations ----------
  // Once a second, accumulate seconds actually played (seeking does not count).
  // Flush to content.js every 30 s and on page unload.
  const newTrack = (id, vd) => ({
    id, lastT: null, acc: 0, total: 0, title: (vd && vd.title) || '', author: (vd && vd.author) || '', duration: 0,
    pos: 0, maxPos: 0, rate: 1, seeksFwd: 0, seeksBack: 0, ended: false, startedAt: Date.now(),
  });
  let track = newTrack('', null);

  function flushWatch(sync) {
    if (track.id && track.acc >= 1) {
      track.total += track.acc;
      const rec = {
        id: track.id, title: track.title, author: track.author,
        duration: track.duration, watched: Math.round(track.acc),
        position: Math.round(track.pos), rate: track.rate,
      };
      if (sync) document.dispatchEvent(new CustomEvent('mytube-watch', { detail: JSON.stringify(rec) }));
      else window.postMessage({ source: 'mytube-player', type: 'watch', rec }, '*');
    }
    track.acc = 0;
  }

  // Full metadata of the current video from the player response, for the dataset.
  function videoMeta(p, id) {
    let pr = null;
    try { pr = p.getPlayerResponse ? p.getPlayerResponse() : null; } catch (e) { /* no API */ }
    if (!pr || !pr.videoDetails || pr.videoDetails.videoId !== id) {
      const init = window.ytInitialPlayerResponse;
      pr = init && init.videoDetails && init.videoDetails.videoId === id ? init : null;
    }
    if (!pr) return null;
    const vd = pr.videoDetails || {};
    const mf = (pr.microformat && pr.microformat.playerMicroformatRenderer) || {};
    return {
      id, title: vd.title || '', channelId: vd.channelId || '', channelName: vd.author || '',
      duration: Number(vd.lengthSeconds) || 0, viewCount: Number(vd.viewCount) || null,
      keywords: Array.isArray(vd.keywords) ? vd.keywords.slice(0, 50) : [],
      description: String(vd.shortDescription || '').slice(0, 2000),
      category: mf.category || '', publishDate: mf.publishDate || '', isLive: !!vd.isLiveContent,
      familySafe: mf.isFamilySafe !== false,
    };
  }

  function endWatch() {
    if (!track.id) return;
    flushWatch();
    window.postMessage({
      source: 'mytube-player', type: 'watch-end',
      rec: {
        id: track.id, watched: Math.round(track.total), duration: track.duration, maxPos: Math.round(track.maxPos),
        seeksFwd: track.seeksFwd, seeksBack: track.seeksBack, ended: track.ended, rate: track.rate,
        startedAt: track.startedAt, wallSec: Math.round((Date.now() - track.startedAt) / 1000),
      },
    }, '*');
  }

  function tickWatch() {
    const p = player();
    if (!p || typeof p.getPlayerState !== 'function') {
      if (track.id) { endWatch(); track = newTrack('', null); }
      return;
    }
    let vd = {};
    try { vd = p.getVideoData() || {}; } catch (e) { /* no data */ }
    const id = vd.video_id || '';
    if (id !== track.id) {
      endWatch();
      track = newTrack(id, vd);
      if (id) {
        const meta = videoMeta(p, id);
        window.postMessage({ source: 'mytube-player', type: 'watch-start', rec: { id, title: vd.title || '', author: vd.author || '' }, meta }, '*');
        if (!meta) setTimeout(() => { const m = videoMeta(player(), id); if (m) window.postMessage({ source: 'mytube-player', type: 'video-meta', meta: m }, '*'); }, 2500);
      }
    }
    if (!id) return;
    if (!track.title && vd.title) track.title = vd.title;
    if (!track.author && vd.author) track.author = vd.author;
    try { const d = p.getDuration(); if (d > 0 && d < 1e7) track.duration = Math.round(d); } catch (e) { /* no data */ }
    let state = -1;
    let t = null;
    try { state = p.getPlayerState(); t = p.getCurrentTime(); } catch (e) { /* no data */ }
    if (typeof t === 'number') {
      if (track.lastT !== null) {
        const dt = t - track.lastT;
        if (dt > 3) track.seeksFwd++;
        else if (dt < -1) track.seeksBack++;
      }
      track.pos = t;
      if (t > track.maxPos) track.maxPos = t;
    }
    if (state === 0 && !track.ended) { track.ended = true; window.postMessage({ source: 'mytube-player', type: 'ended', id }, '*'); }
    try { const r = p.getPlaybackRate(); if (r > 0) track.rate = r; } catch (e) { /* no API */ }
    if (state === 1 && typeof t === 'number') {
      if (track.lastT !== null) {
        const dt = t - track.lastT;
        if (dt > 0 && dt < 3) track.acc += dt;
      }
      track.lastT = t;
    } else {
      track.lastT = typeof t === 'number' ? t : null;
    }
  }

  setInterval(tickWatch, 1000);
  setInterval(() => flushWatch(), 30000);
  document.addEventListener('yt-navigate-start', () => flushWatch());
  window.addEventListener('pagehide', () => flushWatch(true));

  // ---------- SponsorBlock ----------
  // Segments arrive from content.js (type 'sb'). On timeupdate: skip or mute, draw markers on
  // the progress bar. Seeking back into a skipped segment disables it until the video changes.
  const SB_COLORS = {
    sponsor: '#00d400', selfpromo: '#ffff00', interaction: '#cc00ff', intro: '#00ffff',
    outro: '#0202ed', preview: '#008fd6', music_offtopic: '#ff9900', filler: '#7300ff',
  };
  const SB_LABELS = {
    sponsor: 'sponsor', selfpromo: 'self-promo', interaction: 'subscribe reminder', intro: 'intro',
    outro: 'outro', preview: 'preview', music_offtopic: 'non-music', filler: 'filler',
  };
  const sb = { cfg: null, videoID: '', segments: [], skipped: new Set(), allowed: new Set(), mutedBy: null, count: 0, toastTimer: 0 };

  const sbVideo = () => document.querySelector('#movie_player video.html5-main-video, video.html5-main-video');

  function sbSetConfig(c) {
    sb.cfg = c || null;
    if (!sb.cfg || !sb.cfg.enabled) sbSetSegments('', []);
    else { sbAttach(); sbMarkers(); }
  }

  function sbSetSegments(videoID, segments) {
    sb.videoID = videoID;
    sb.segments = Array.isArray(segments) ? segments : [];
    sb.skipped = new Set();
    sb.allowed = new Set();
    sb.count = 0;
    sbUnmute();
    sbAttach();
    sbMarkers();
    sbReport();
  }

  function sbMode(s) {
    const m = sb.cfg && sb.cfg.categories ? sb.cfg.categories[s.category] : 'off';
    if (m === 'skip' && s.action === 'mute') return 'mute';
    return m || 'off';
  }

  function sbAttach() {
    const v = sbVideo();
    if (!v || v.__mytubeSb) return;
    v.__mytubeSb = true;
    v.addEventListener('timeupdate', sbTick);
    v.addEventListener('seeking', sbSeek);
    v.addEventListener('durationchange', sbMarkers);
  }

  function sbActive() {
    return !!(sb.cfg && sb.cfg.enabled && sb.segments.length && sb.videoID && sb.videoID === currentVideoId());
  }

  function sbTick(e) {
    if (!sbActive()) { sbUnmute(); return; }
    const v = e.target;
    const t = v.currentTime;
    let mute = false;
    for (const s of sb.segments) {
      if (t < s.start || t >= s.end) continue;
      const mode = sbMode(s);
      if (mode === 'skip') {
        if (sb.allowed.has(s.uuid) || s.end - t < 0.25) continue;
        v.currentTime = s.end;
        sb.skipped.add(s.uuid);
        sb.count++;
        sbToast(s);
        sbReport();
        window.postMessage({ source: 'mytube-player', type: 'sb-skip', rec: { id: sb.videoID, category: s.category, start: s.start, end: s.end, uuid: s.uuid } }, '*');
        return;
      }
      if (mode === 'mute') mute = true;
    }
    if (mute && !sb.mutedBy) { sb.mutedBy = { was: v.muted }; v.muted = true; }
    else if (!mute && sb.mutedBy) sbUnmute();
  }

  function sbUnmute() {
    if (!sb.mutedBy) return;
    const v = sbVideo();
    if (v) v.muted = sb.mutedBy.was;
    sb.mutedBy = null;
  }

  function sbSeek(e) {
    if (!sbActive()) return;
    const t = e.target.currentTime;
    for (const s of sb.segments) {
      if (t >= s.start && t < s.end && sb.skipped.has(s.uuid)) sb.allowed.add(s.uuid);
    }
  }

  function sbToast(s) {
    if (!sb.cfg.toast) return;
    const host = document.getElementById('movie_player');
    if (!host) return;
    let el = document.getElementById('mytube-sb-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'mytube-sb-toast';
      el.style.cssText = 'position:absolute;left:12px;bottom:60px;z-index:60;background:rgba(20,20,20,.9);color:#eee;' +
        'font:13px/1.3 Roboto,Arial,sans-serif;padding:8px 12px;border-radius:6px;display:flex;gap:10px;align-items:center;' +
        'box-shadow:0 2px 10px rgba(0,0,0,.5);transition:opacity .3s';
      host.appendChild(el);
    }
    el.replaceChildren();
    el.append(`Skipped: ${SB_LABELS[s.category] || s.category}`);
    const back = document.createElement('button');
    back.textContent = 'Undo';
    back.style.cssText = 'background:#444;color:#fff;border:0;border-radius:4px;padding:4px 8px;cursor:pointer;font:inherit';
    back.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const v = sbVideo();
      sb.allowed.add(s.uuid);
      if (v) v.currentTime = s.start;
      el.remove();
      window.postMessage({ source: 'mytube-player', type: 'sb-undo', rec: { id: sb.videoID, category: s.category, uuid: s.uuid } }, '*');
    });
    el.appendChild(back);
    el.style.opacity = '1';
    clearTimeout(sb.toastTimer);
    sb.toastTimer = setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 350); }, 4000);
  }

  function sbMarkers() {
    const bar = document.querySelector('#movie_player .ytp-progress-bar');
    let box = document.getElementById('mytube-sb-markers');
    const show = sbActive() && sb.cfg.showMarkers;
    if (!show) { if (box) box.remove(); return; }
    if (!bar) return;
    const v = sbVideo();
    const dur = (v && v.duration) || (sb.segments[0] && sb.segments[0].duration) || 0;
    if (!dur) return;
    if (!box) {
      box = document.createElement('div');
      box.id = 'mytube-sb-markers';
      box.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:40';
    }
    if (box.parentElement !== bar) bar.appendChild(box);
    box.replaceChildren();
    for (const s of sb.segments) {
      if (sbMode(s) === 'off') continue;
      const m = document.createElement('div');
      const left = Math.max(0, Math.min(100, (s.start / dur) * 100));
      const width = Math.max(0.2, Math.min(100 - left, ((s.end - s.start) / dur) * 100));
      m.style.cssText = `position:absolute;top:0;height:100%;left:${left}%;width:${width}%;background:${SB_COLORS[s.category] || '#fff'};opacity:.7`;
      m.title = SB_LABELS[s.category] || s.category;
      box.appendChild(m);
    }
  }

  function sbReport() {
    window.postMessage({
      source: 'mytube-player', type: 'sb-info',
      info: { videoID: sb.videoID, segments: sb.segments.filter((s) => sbMode(s) !== 'off').length, skipped: sb.count },
    }, '*');
  }

  document.addEventListener('yt-navigate-finish', () => {
    sbUnmute();
    let n = 0;
    const t = setInterval(() => { sbAttach(); sbMarkers(); if (++n > 20) clearInterval(t); }, 500);
  });
})();
