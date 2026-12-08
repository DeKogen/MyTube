// Commit one picture per visible visit. A late frame can replace the original
// once its card leaves the viewport, or on a subsequent visit from the cache.
const MYTUBE_REPLAY_CARDS = (() => {
  const HOME = 'ytd-browse[page-subtype="home"] ytd-rich-grid-renderer';
  const CARD = 'ytd-rich-item-renderer, ytd-grid-video-renderer, yt-lockup-view-model';
  const EXCLUDED = '[hidden],[inert],[aria-hidden="true"],ytd-rich-section-renderer,ytd-rich-shelf-renderer,ytd-reel-shelf-renderer,ytd-playlist-renderer';
  const MEDIA = 'yt-thumbnail-view-model, ytd-thumbnail, a#thumbnail, .yt-lockup-view-model__content-image, .yt-lockup-view-model-wiz__content-image';
  const records = new Map(), owners = new WeakMap(), visible = new Set();
  const FIRST_IMAGE_WAIT = 900, LOOKUP_TIMEOUT = 15000;
  let enabled = false, screenThumbnails = false, navigating = false, grid, pages, mutations, intersections, sizes;
  let scheduled = 0, active = 0;

  function notify() {
    document.dispatchEvent(new Event('mytube-replay-card-change'));
  }

  function outerCard(node) {
    let card = node.closest(CARD);
    if (!card) return null;
    for (let parent; (parent = card.parentElement?.closest(CARD));) card = parent;
    return card;
  }

  function clearFrame(rec) {
    rec.canvas?.remove();
    rec.canvas = null;
    rec.img.removeAttribute('data-mytube-replay-underlay');
    rec.host.removeAttribute('data-mytube-replay-box');
    for (const el of rec.titled || []) {
      if (el.title === rec.title) el.removeAttribute('title');
    }
    rec.titled = [];
    rec.key = null;
  }

  function showPending(rec, on) {
    rec.img.toggleAttribute('data-mytube-replay-await', on);
    rec.host.toggleAttribute('data-mytube-replay-await-box', on);
    rec.pending = on;
    if (!on) { clearTimeout(rec.timer); rec.timer = 0; }
  }

  function inView(rect) {
    return rect.width > 0 && rect.height > 0 && rect.top < innerHeight && rect.bottom > 0 &&
      rect.left < innerWidth && rect.right > 0 && !document.hidden;
  }

  function requiredWidth(rect) {
    return Math.min(1280, Math.ceil(Math.max(rect.width, rect.height * 16 / 9) * devicePixelRatio));
  }

  function adequate(image, width) {
    return image.width >= width && image.height >= Math.floor(width * 9 / 16);
  }

  function nativeLoaded(rec) {
    return rec.img.complete && rec.img.naturalWidth > 1 && getComputedStyle(rec.img).visibility === 'visible';
  }

  function commitNative(rec) {
    if (inView(rec.host.getBoundingClientRect()) && nativeLoaded(rec)) rec.nativeCommitted = true;
    showPending(rec, false);
    notify();
  }

  function forget(rec) {
    records.delete(rec.card);
    owners.delete(rec.host);
    visible.delete(rec);
    intersections.unobserve(rec.host);
    sizes?.unobserve(rec.host);
    showPending(rec, false);
    clearFrame(rec);
    rec.cancel?.();
    notify();
  }

  function inspect(card, keepPainted = false) {
    const old = records.get(card);
    let img, id, host;
    if (grid?.contains(card) && !card.closest(EXCLUDED)) {
      const media = card.querySelector(MEDIA);
      for (const link of card.querySelectorAll('a[href*="/watch?"]')) {
        const image = link.querySelector('img') || media?.querySelector('img');
        if (!image) continue;
        const url = URL.parse(link.href, location.href);
        const videoId = url?.searchParams.get('v');
        if (url?.origin !== location.origin || url.pathname !== '/watch' || url.searchParams.has('list') ||
            !/^[\w-]{11}$/.test(videoId || '')) continue;
        id = videoId;
        img = image;
        host = img.closest(MEDIA) || link;
        // A display:contents component contributes no layout or intersection box.
        while (host !== card && getComputedStyle(host).display === 'contents') host = host.parentElement;
        if (host === card || !host.contains(img)) host = null;
        break;
      }
    }
    if (old && old.img === img && old.id === id && old.host === host) {
      // A renderer may strip unfamiliar children but keep its original image.
      if (old.key && old.canvas?.parentElement !== host) { clearFrame(old); notify(); }
      return;
    }
    if (old) forget(old);
    if (!host) return;
    const rec = {card, img, id, host, key:null, phase:'new', requested:0, deferred:null};
    records.set(card, rec);
    owners.set(host, rec);
    intersections.observe(host);
    sizes?.observe(host);
    const rect = host.getBoundingClientRect();
    rec.nativeCommitted = keepPainted && inView(rect) && nativeLoaded(rec);
    showPending(rec, rect.width > 0 && rect.height > 0 && !rec.nativeCommitted);
    if (inView(rect)) startDeadline(rec);
    notify();
  }

  function validFrame(frame, id) {
    return frame && typeof frame.key === 'string' && frame.key.split(':')[1] === id &&
      /^mytube-frame:[\w-]{11}:[a-f0-9]{64}$/.test(frame.key) &&
      (frame.kind === 'still' || (['peak','middle'].includes(frame.kind) && Number.isFinite(frame.timestamp))) &&
      typeof frame.image === 'string' && frame.image.length <= 280000 && frame.image.startsWith('data:image/jpeg;base64,');
  }

  async function decode(frame, width) {
    const raw = atob(frame.image.slice('data:image/jpeg;base64,'.length));
    const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
    // Decoding bytes works with YouTube's image CSP and does not change the
    // native lazy loader's src, srcset or visibility classes.
    const bitmap = await createImageBitmap(new Blob([bytes], {type:'image/jpeg'}));
    try {
      if (!adequate(bitmap, width) || bitmap.width > 1280 || bitmap.height > 1280) return null;
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d').drawImage(bitmap, 0, 0);
      canvas.className = 'mytube-replay-frame';
      canvas.setAttribute('aria-hidden', 'true');
      return canvas;
    } finally { bitmap.close(); }
  }

  function frameTitle(frame) {
    if (frame.kind === 'still') return 'Video frame';
    const sec = Math.max(0, Math.floor(frame.timestamp));
    const shifted = Number.isFinite(frame.anchorTimestamp) && Math.abs(frame.anchorTimestamp - frame.timestamp) >= 1;
    const label = frame.kind === 'peak' ? (shifted ? 'Near most replayed' : 'Most replayed') :
      (shifted ? 'Near midpoint' : 'Midpoint frame');
    return label + ' · ' + Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  }

  function mount(rec, canvas, frame) {
    let branch = rec.img;
    while (branch.parentElement !== rec.host) {
      branch = branch.parentElement;
      if (!branch) return;
    }
    rec.host.setAttribute('data-mytube-replay-box', getComputedStyle(rec.host).position);
    // Place the pixels alongside the native image, beneath badges and controls.
    // The host gives them a full thumbnail box even if YouTube's img is still
    // a one-pixel lazy placeholder or has failed to load.
    rec.canvas = canvas;
    rec.key = frame.key;
    rec.title = frameTitle(frame);
    rec.titled = [rec.img, rec.host].filter(el => !el.title);
    for (const el of rec.titled) el.title = rec.title;
    rec.host.insertBefore(canvas, branch.nextSibling);
    rec.img.setAttribute('data-mytube-replay-underlay', '');
  }

  function holdOriginal(rec, rect) {
    if (rec.pending || !inView(rect)) return false;
    rec.nativeCommitted ||= nativeLoaded(rec);
    return rec.nativeCommitted;
  }

  async function present(rec, frame, stop) {
    if (!validFrame(frame, rec.id) || records.get(rec.card) !== rec || rec.key) return;
    const rect = rec.host.getBoundingClientRect();
    if (holdOriginal(rec, rect)) {
      rec.deferred = frame;
      return;
    }
    const decoding = decode(frame, requiredWidth(rect));
    const canvas = await (stop ? Promise.race([decoding, stop]) : decoding);
    if (!canvas || records.get(rec.card) !== rec || rec.key) return;
    inspect(rec.card);
    if (records.get(rec.card) !== rec) return;
    const current = rec.host.getBoundingClientRect();
    if (!adequate(canvas, requiredWidth(current))) return;
    if (holdOriginal(rec, current)) {
      rec.deferred = frame;
      return;
    }
    mount(rec, canvas, frame);
    showPending(rec, false);
    notify();
  }

  async function load(rec, width, cachedOnly) {
    rec.requested = width;
    rec.phase = cachedOnly ? 'cache' : 'loading';
    if (!cachedOnly) active++;
    let deadline;
    let miss = false;
    try {
      const stop = new Promise(resolve => {
        rec.cancel = () => resolve(null);
        deadline = setTimeout(rec.cancel, cachedOnly ? FIRST_IMAGE_WAIT : LOOKUP_TIMEOUT);
      });
      const request = {type:'mytube-replay-frame', id:rec.id, width};
      if (cachedOnly) request.cachedOnly = true;
      const frame = await Promise.race([chrome.runtime.sendMessage(request), stop]);
      if (records.get(rec.card) !== rec) return;
      if (frame) await present(rec, frame, stop);
      miss = cachedOnly && !rec.key && !rec.deferred;
    } catch { miss = cachedOnly; }
    finally {
      clearTimeout(deadline);
      rec.cancel = null;
      rec.phase = miss ? 'queued' : 'done';
      if (!cachedOnly) active--;
      if (!miss && records.get(rec.card) === rec && rec.pending) commitNative(rec);
      notify();
      schedule();
    }
  }

  function startDeadline(rec) {
    if (rec.pending && !rec.timer) rec.timer = setTimeout(() => commitNative(rec), FIRST_IMAGE_WAIT);
  }

  function drain() {
    scheduled = 0;
    if (!grid || document.hidden) return;
    for (const rec of visible) {
      const r = rec.host.getBoundingClientRect();
      if (!inView(r) || rec.card.closest(EXCLUDED)) continue;
      startDeadline(rec);
      if (!rec.host.checkVisibility({opacityProperty:true, visibilityProperty:true})) continue;
      const width = requiredWidth(r);
      if (!rec.pending && !rec.key && nativeLoaded(rec)) rec.nativeCommitted = true;
      // When resizing makes a displayed frame too small, release it once and
      // warm a larger result for the next visit. Never enlarge a soft canvas.
      if (rec.key && !adequate(rec.canvas, width)) { clearFrame(rec); notify(); }
      if (rec.phase === 'done' && width > rec.requested && !rec.key) {
        rec.deferred = null;
        rec.phase = 'new';
      }
      if (rec.phase === 'new') load(rec, width, true);
      else if (active < 2 && rec.phase === 'queued') load(rec, width, false);
    }
  }

  function schedule() {
    if (!scheduled && grid) scheduled = requestAnimationFrame(drain);
  }

  function collect(node, cards) {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const card = outerCard(node);
    if (card) cards.add(card);
    else for (const el of node.querySelectorAll(CARD)) cards.add(outerCard(el));
  }

  function changed(batch) {
    const cards = new Set();
    for (const record of batch) {
      const card = outerCard(record.target);
      if (card) cards.add(card);
      else if (record.type === 'childList') {
        for (const node of record.removedNodes) collect(node, cards);
        for (const node of record.addedNodes) collect(node, cards);
      } else if (['hidden','inert','aria-hidden'].includes(record.attributeName)) collect(record.target, cards);
    }
    for (const card of cards) inspect(card);
    schedule();
  }

  function bind(next, keepPainted = false) {
    if (grid === next) return;
    mutations?.disconnect();
    for (const rec of records.values()) forget(rec);
    intersections?.disconnect();
    sizes?.disconnect();
    cancelAnimationFrame(scheduled);
    scheduled = 0;
    grid = next;
    if (!grid) return;
    intersections = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const rec = owners.get(entry.target);
        if (!rec) continue;
        if (entry.isIntersecting) visible.add(rec);
        else {
          visible.delete(rec);
          if (rec.deferred) {
            const frame = rec.deferred;
            rec.deferred = null;
            present(rec, frame).catch(() => {});
          }
        }
      }
      schedule();
    });
    sizes = new ResizeObserver(schedule);
    mutations = new MutationObserver(changed);
    mutations.observe(grid, {subtree:true, childList:true, attributes:true,
      attributeFilter:['href','hidden','inert','aria-hidden','class','style','data-mytube-rec','data-mytube-ready']});
    const cards = new Set();
    collect(grid, cards);
    for (const card of cards) inspect(card, keepPainted);
  }

  function discover(keepPainted = false) {
    if (navigating || !enabled || location.pathname !== '/' || document.fullscreenElement) { bind(null); return; }
    if (grid?.isConnected && grid.matches(HOME) && !grid.closest(EXCLUDED)) return;
    bind(Array.from(document.querySelectorAll(HOME)).find(el => !el.closest(EXCLUDED)) || null, keepPainted === true);
  }

  function navStart() { navigating = true; bind(null); }
  function navFinish() {
    navigating = false;
    discover(document.readyState === 'complete' || performance.getEntriesByName('first-contentful-paint').length > 0);
  }

  function setEnabled(on, screen = false) {
    if (!window.IntersectionObserver || !window.ResizeObserver || typeof createImageBitmap !== 'function') return;
    if (screenThumbnails !== screen) {
      screenThumbnails = screen;
      notify();
    }
    if (enabled === on) return;
    enabled = on;
    const listen = on ? 'addEventListener' : 'removeEventListener';
    document[listen]('yt-navigate-start', navStart);
    document[listen]('yt-navigate-finish', navFinish);
    document[listen]('fullscreenchange', discover);
    document[listen]('visibilitychange', schedule);
    window[listen]('popstate', navFinish);
    window[listen]('resize', schedule);
    if (on) {
      pages = new MutationObserver(discover);
      pages.observe(document, {subtree:true, childList:true, attributes:true, attributeFilter:['hidden','inert','aria-hidden','page-subtype']});
    } else pages?.disconnect();
    navFinish();
  }

  function thumbnailKey(card, id) {
    const rec = records.get(card);
    if (rec?.id !== id) return null;
    return rec.pending && screenThumbnails ? '' : rec.key;
  }

  return {setEnabled, thumbnailKey};
})();
