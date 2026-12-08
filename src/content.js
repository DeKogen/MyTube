// Content script (isolated world): hides elements from the registry and custom selectors,
// runs behavioural toggles, forwards settings to player.js, implements the element picker.

(() => {
  MYTUBE_RECS.preparePage();
  const STYLE_ID = 'mytube-style';
  let S = null;
  let lastQuality = null;

  // ---------- CSS ----------
  function styleEl() {
    let el = document.getElementById(STYLE_ID);
    if (!el) {
      el = document.createElement('style');
      el.id = STYLE_ID;
      (document.head || document.documentElement).appendChild(el);
    }
    return el;
  }

  function validSelector(sel) {
    try {
      document.createDocumentFragment().querySelector(sel);
      return true;
    } catch (e) {
      return false;
    }
  }

  function buildCss(s) {
    const parts = [];
    for (const item of MYTUBE_REGISTRY) {
      if (!s.toggles[item.id]) continue;
      if (item.requires && !item.requires.every((id) => s.toggles[id])) continue;
      if (item.css) parts.push(`${item.css}{display:none!important}`);
      if (item.style) parts.push(item.style);
    }
    for (const c of s.custom) {
      if (!c.enabled || !validSelector(c.selector)) continue;
      parts.push(`${c.selector}{display:none!important}`);
    }
    return parts.join('\n');
  }

  function applyCss() {
    if (!S) return;
    mytubeSetAppearance(mytubeWantsGrayscale(S));
    styleEl().textContent = S.enabled ? buildCss(S) : '';
    MYTUBE_WHOLE_ROWS.setEnabled(S.enabled && S.toggles['whole-rows'] && !S.toggles['home-feed']);
    MYTUBE_REPLAY_CARDS.setEnabled(S.enabled && S.toggles['replay-frames'] && !S.toggles['home-feed'],
      S.recs.enabled && S.recs.ai.visualEnabled);
  }

  // ---------- bridge to player.js (MAIN world) ----------
  function pushToPlayer() {
    if (!S) return;
    const ads = S.enabled && !!S.toggles['ads-video'];
    // player.js reads this synchronously at document_start, before settings can arrive
    try { localStorage.setItem('mytube-ads', ads ? '1' : '0'); } catch (e) { /* no storage */ }
    window.postMessage(
      {
        source: 'mytube', type: 'settings',
        quality: S.enabled ? S.quality : { enabled: false },
        sponsorblock: S.enabled ? S.sponsorblock : { enabled: false },
        ads,
      },
      '*'
    );
  }

  // ---------- SponsorBlock ----------
  let sbRequested = '';   // videoID + categories already requested
  let lastSb = null;      // last summary from player.js, shown in the popup

  async function syncSponsorBlock() {
    if (!S || !S.enabled || !S.sponsorblock.enabled || !location.pathname.startsWith('/watch')) return;
    const videoID = new URLSearchParams(location.search).get('v') || '';
    if (!videoID) return;
    const cats = Object.entries(S.sponsorblock.categories).filter(([, m]) => m !== 'off').map(([c]) => c).join(',');
    const key = videoID + '|' + cats;
    if (key === sbRequested) return;
    sbRequested = key;
    try {
      const r = await chrome.runtime.sendMessage({ type: 'sb', videoID, cfg: S.sponsorblock });
      if (r && Array.isArray(r.segments)) {
        window.postMessage({ source: 'mytube', type: 'sb', videoID, segments: r.segments }, '*');
      } else {
        sbRequested = '';
      }
    } catch (err) {
      sbRequested = '';
    }
  }

  window.addEventListener('message', async (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'mytube-player') return;
    if (e.data.type === 'ready') {
      pushToPlayer();
      syncSponsorBlock();
    } else if (e.data.type === 'sb-info') {
      lastSb = e.data.info;
    } else if (e.data.type === 'need-speed') {
      if (!S) return;
      try {
        const r = await chrome.runtime.sendMessage({ type: 'speed', probe: S.quality.probe });
        if (r && typeof r.mbps === 'number') {
          window.postMessage({ source: 'mytube', type: 'speed', mbps: r.mbps }, '*');
        }
      } catch (err) {
        /* background unavailable */
      }
    } else if (e.data.type === 'applied') {
      lastQuality = e.data.info;
    } else if (e.data.type === 'watch') {
      MYTUBE_RECS.recordWatch(e.data.rec);
      MYTUBE_LOG.event('watch_progress', { videoId: e.data.rec.id, watched: e.data.rec.watched, position: e.data.rec.position, rate: e.data.rec.rate });
      if (e.data.rec.duration > 0 && e.data.rec.position / e.data.rec.duration >= 0.8) MYTUBE_RECS.askVerdict(e.data.rec.id);
    } else if (e.data.type === 'ended') {
      MYTUBE_RECS.askVerdict(e.data.id);
    } else if (e.data.type === 'watch-start') {
      const ch = MYTUBE_RECS.currentChannel ? MYTUBE_RECS.currentChannel(e.data.rec.id) : null;
      MYTUBE_LOG.event('watch_start', {
        videoId: e.data.rec.id, title: e.data.rec.title, channelName: (ch && ch.name) || e.data.rec.author, channelKey: (ch && ch.key) || '',
        fromVideo: nav.lastVideo, fromPage: nav.lastPage, hour: new Date().getHours(),
      });
      if (e.data.meta) MYTUBE_LOG.video({ ...e.data.meta, channelKey: (ch && ch.key) || '' });
      nav.lastVideo = e.data.rec.id;
    } else if (e.data.type === 'video-meta') {
      MYTUBE_LOG.video(e.data.meta);
    } else if (e.data.type === 'watch-end') {
      const r = e.data.rec;
      MYTUBE_LOG.event('watch_end', {
        videoId: r.id, watched: r.watched, duration: r.duration, completion: r.duration ? Math.round((Math.min(r.watched, r.duration) / r.duration) * 100) : null,
        maxPos: r.maxPos, seeksFwd: r.seeksFwd, seeksBack: r.seeksBack, ended: r.ended, rate: r.rate, wallSec: r.wallSec,
      });
    } else if (e.data.type === 'sb-skip') {
      MYTUBE_LOG.event('sb_skip', e.data.rec);
    } else if (e.data.type === 'sb-undo') {
      MYTUBE_LOG.event('sb_undo', e.data.rec);
    }
  });
  // Synchronous channel for page unload (postMessage may not get delivered).
  document.addEventListener('mytube-watch', (e) => {
    try { MYTUBE_RECS.recordWatch(JSON.parse(e.detail)); } catch (err) { /* malformed payload */ }
  });

  // ---------- behavioural toggles ----------
  function runActions() {
    if (!S || !S.enabled) return;
    const t = S.toggles;
    if (t['home-redirect'] && location.pathname === '/' && !location.search) {
      location.replace('https://www.youtube.com/feed/subscriptions');
      return;
    }
    if (t['shorts-redirect']) {
      const m = location.pathname.match(/^\/shorts\/([A-Za-z0-9_-]{6,})/);
      if (m) {
        location.replace('https://www.youtube.com/watch?v=' + m[1]);
        return;
      }
    }
    if (t['autoplay-off']) autoplayOff();
  }

  function autoplayOff() {
    let n = 0;
    const timer = setInterval(() => {
      const btn = document.querySelector('.ytp-autonav-toggle-button');
      if (btn) {
        clearInterval(timer);
        if (btn.getAttribute('aria-checked') === 'true') btn.click();
      } else if (++n > 40) {
        clearInterval(timer);
      }
    }, 250);
  }

  // ---------- card filter by badge text ----------
  // For toggles with words/pattern: search badges and metadata of each card and set
  // data-mytube-<id>; the registry CSS hides matching cards.
  const CARD_SEL = 'ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer, ytd-compact-video-renderer, ytd-playlist-video-renderer, yt-lockup-view-model';
  const BADGE_SEL = [
    '#metadata-line', '.yt-content-metadata-view-model', 'ytd-badge-supported-renderer',
    'badge-shape', '.badge-shape-wiz__text', '.yt-badge-shape__text',
    'ytd-thumbnail-overlay-time-status-renderer', 'yt-thumbnail-overlay-badge-view-model',
    'yt-thumbnail-bottom-overlay-view-model', 'ytd-toggle-button-renderer', 'yt-button-view-model',
  ].join(',');
  let filterObserver = null;
  const badgeFilters = MYTUBE_REGISTRY.filter(it => it.words || it.pattern);
  let enabledFilters = [];
  const shelfHeading = 'ytd-rich-section-renderer :is(#header, #title-container) :is(#title, [role="heading"], h2)';
  let labelSelector = '';

  function markLabel(element) {
    const text = element.textContent.replace(/\s+/g, ' ').trim();
    const label = (element.getAttribute('aria-label') || '').trim();
    if (element.matches(MYTUBE_SURVEY_ATTACHMENT)) {
      // The modern attachment host also holds content such as chapter links.
      const question = /(?:how (?:is|was) this recommendation|как вам эта рекомендация|как вы оцениваете эту рекомендацию)\s*\?/i;
      element.toggleAttribute('data-mytube-rating-prompt', question.test(text) || question.test(label));
    } else if (element.matches(MYTUBE_BADGE_LABEL)) {
      const paid = /^(?:youtube featured|youtube premium|premium(?: only)?|pay to watch|buy or rent|рекомендует youtube|только (?:с |для подписчиков )?premium|платный просмотр|купить или взять напрокат)$/i;
      element.toggleAttribute('data-mytube-paid-badge', paid.test(text) || paid.test(label));
    } else if (element.matches(shelfHeading)) {
      element.toggleAttribute('data-mytube-featured-heading', /^(?:youtube featured|рекомендует youtube)$/i.test(text));
    }
  }

  function filterRe(f) {
    if (!f.re) {
      const src = f.pattern || f.words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
      try { f.re = new RegExp(src, 'i'); } catch (e) { f.re = /$^/; }
    }
    return f.re;
  }

  function runFilters(cards) {
    for (const card of cards) {
      let text = '';
      // Lockups are also used for channels and playlists on search pages.
      if (enabledFilters.length && (card.localName !== 'yt-lockup-view-model' ||
        card.querySelector('a[href*="/watch?v="], a[href^="/shorts/"]'))) {
        for (const b of card.querySelectorAll(BADGE_SEL)) {
          text += ' ' + b.textContent + ' ' + (b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('overlay-style') || '');
        }
      }
      for (const f of badgeFilters) {
        const attr = 'data-mytube-' + f.id;
        const hit = enabledFilters.includes(f) && filterRe(f).test(text);
        if (hit && !card.hasAttribute(attr)) card.setAttribute(attr, '1');
        if (!hit && card.hasAttribute(attr)) card.removeAttribute(attr);
      }
    }
  }

  function filterChangedCards(records) {
    const cards = new Set();
    const labels = new Set();
    const ownUi = '[class^="mytube-"], [id^="mytube-"]';
    for (const record of records) {
      const target = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
      if (target?.isConnected && !target.closest(ownUi)) {
        if (labelSelector) {
          for (let label = target.closest(labelSelector); label; label = label.parentElement?.closest(labelSelector)) labels.add(label);
        }
        // A lockup can sit inside a rich item. Both renderers read its badges.
        for (let card = target.closest(CARD_SEL); card; card = card.parentElement?.closest(CARD_SEL)) cards.add(card);
      }
      for (const node of record.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE || !node.isConnected || node.matches(ownUi)) continue;
        if (node.matches(CARD_SEL)) cards.add(node);
        if (node.firstElementChild) for (const card of node.querySelectorAll(CARD_SEL)) cards.add(card);
        if (labelSelector) {
          if (node.matches(labelSelector)) labels.add(node);
          if (node.firstElementChild) for (const label of node.querySelectorAll(labelSelector)) labels.add(label);
        }
      }
    }
    // Mutation observers run before paint, including when YouTube recycles a card.
    runFilters(cards);
    for (const label of labels) markLabel(label);
  }

  function setupFilters() {
    enabledFilters = S?.enabled ? badgeFilters.filter(f => S.toggles[f.id]) : [];
    labelSelector = S?.enabled ? [
      S.toggles.surveys && MYTUBE_SURVEY_ATTACHMENT,
      S.toggles.promo && MYTUBE_BADGE_LABEL,
      S.toggles.promo && shelfHeading,
    ].filter(Boolean).join(', ') : '';
    if ((enabledFilters.length || labelSelector) && !filterObserver) {
      filterObserver = new MutationObserver(filterChangedCards);
      filterObserver.observe(document, { childList: true, subtree: true, characterData: true,
        attributeFilter: ['aria-label', 'overlay-style', 'href'] });
    } else if (!enabledFilters.length && !labelSelector && filterObserver) {
      filterObserver.disconnect();
      filterObserver = null;
    }
    runFilters(document.querySelectorAll(CARD_SEL));
    if (labelSelector) for (const el of document.querySelectorAll(labelSelector)) markLabel(el);
  }

  // ---------- messages from popup / background ----------
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (!msg || typeof msg !== 'object') return false;
    if (msg.type === 'startPicker') {
      startPicker();
      reply({ ok: true });
    } else if (msg.type === 'status') {
      reply({ enabled: !!(S && S.enabled), quality: lastQuality, recs: MYTUBE_RECS.status(), sponsorblock: lastSb });
    } else if (msg.type === 'mytube-can-assess-card') {
      reply({ visible: MYTUBE_RECS.canAssessCard(msg.id, msg.thumbnail) });
    }
    return false;
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.settings) return;
    S = mytubeMerge(changes.settings.newValue);
    applyCss();
    pushToPlayer();
    setupFilters();
    MYTUBE_LOG.setEnabled(S.enabled && S.dataset.enabled);
    MYTUBE_RECS.setSettings(S.recs, S.enabled);
    syncSponsorBlock();
  });

  mytubeLoad().then((s) => {
    // A settings change may have arrived while the initial read was pending.
    S ??= s;
    applyCss();
    pushToPlayer();
    runActions();
    setupFilters();
    MYTUBE_LOG.setEnabled(S.enabled && S.dataset.enabled);
    MYTUBE_RECS.setSettings(S.recs, S.enabled);
    syncSponsorBlock();
    onNavigateLog();
  });
  document.addEventListener('yt-navigate-finish', () => {
    runActions();
    if (enabledFilters.length) runFilters(document.querySelectorAll(CARD_SEL));
    syncSponsorBlock();
    onNavigateLog();
  });

  // ---------- dataset events: navigation, search, like/dislike/subscribe ----------
  const nav = { lastPage: '', lastVideo: '' };
  function pageKind() {
    const p = location.pathname;
    if (p === '/') return 'home';
    if (p.startsWith('/feed/subscriptions')) return 'subs';
    if (p.startsWith('/results')) return 'search';
    if (p.startsWith('/watch')) return 'watch';
    if (p.startsWith('/@') || p.startsWith('/channel/') || p.startsWith('/c/') || p.startsWith('/user/')) return 'channel';
    return 'other';
  }
  function onNavigateLog() {
    const kind = pageKind();
    const data = { page: kind, path: location.pathname };
    if (kind === 'search') data.query = new URLSearchParams(location.search).get('search_query') || '';
    if (kind === 'watch') data.videoId = new URLSearchParams(location.search).get('v') || '';
    if (kind === 'channel') data.channel = location.pathname.split('/').slice(1, 2).join('');
    MYTUBE_LOG.event('navigate', data);
    nav.lastPage = kind;
  }
  document.addEventListener('click', (e) => {
    const el = e.target && e.target.closest && e.target.closest('like-button-view-model button, dislike-button-view-model button, #segmented-like-button button, #segmented-dislike-button button, ytd-subscribe-button-renderer button, yt-subscribe-button-view-model button, #subscribe-button button');
    if (!el || !location.pathname.startsWith('/watch')) return;
    const videoId = new URLSearchParams(location.search).get('v') || '';
    const isDislike = !!el.closest('dislike-button-view-model, #segmented-dislike-button');
    const isLike = !isDislike && !!el.closest('like-button-view-model, #segmented-like-button');
    const pressed = el.getAttribute('aria-pressed') === 'true';   // state before the click
    if (isLike || isDislike) {
      MYTUBE_LOG.event('reaction', { videoId, action: (pressed ? 'un' : '') + (isLike ? 'like' : 'dislike') });
    } else {
      const ch = MYTUBE_RECS.currentChannel ? MYTUBE_RECS.currentChannel(videoId) : null;
      const txt = (el.textContent || '').trim().toLowerCase();
      MYTUBE_LOG.event('subscribe', { videoId, channelKey: ch ? ch.key : '', channelName: ch ? ch.name : '', action: /subscribed|вы подписаны|подписк/.test(txt) ? 'unsubscribe' : 'subscribe' });
    }
  }, true);

  // ---------- element picker ----------
  let picker = null;

  const PICK_CSS = `
#mytube-pick-box{position:fixed;z-index:2147483646;pointer-events:none;background:rgba(255,60,60,.18);outline:2px solid #ff3c3c;border-radius:2px;transition:all .05s}
#mytube-pick-panel{position:fixed;right:16px;bottom:16px;z-index:2147483647;width:420px;max-height:60vh;overflow:auto;background:#1b1b1f;color:#eee;font:13px/1.4 system-ui,Segoe UI,Arial,sans-serif;border:1px solid #444;border-radius:8px;box-shadow:0 8px 30px rgba(0,0,0,.5)}
#mytube-pick-panel .mt-head{padding:10px 12px;border-bottom:1px solid #333;font-weight:600}
#mytube-pick-panel .mt-sub{padding:6px 12px;color:#aaa;font-size:12px}
#mytube-pick-panel .mt-item{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid #2a2a2e;cursor:pointer}
#mytube-pick-panel .mt-item:hover{background:#2a2a30}
#mytube-pick-panel .mt-sel{flex:1;font-family:ui-monospace,Consolas,monospace;font-size:12px;word-break:break-all}
#mytube-pick-panel .mt-count{color:#9ad;white-space:nowrap}
#mytube-pick-panel .mt-foot{padding:8px 12px;display:flex;gap:8px}
#mytube-pick-panel button{background:#333;color:#eee;border:1px solid #555;border-radius:6px;padding:5px 10px;cursor:pointer;font:inherit}
#mytube-pick-panel button:hover{background:#444}
#mytube-pick-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;background:#1b1b1f;color:#eee;padding:10px 16px;border-radius:8px;border:1px solid #444;font:13px system-ui,sans-serif}
`;

  function ownSelector(el) {
    const tag = el.localName;
    if (!tag || tag === 'html' || tag === 'body') return tag || '';
    if (el.id && !/^\d/.test(el.id)) return `${tag}#${CSS.escape(el.id)}`;
    const classes = [...el.classList].filter(
      (c) => c !== 'style-scope' && c !== 'yt-simple-endpoint' && !/^(ytd|tp-yt)-/.test(c)
    );
    if (classes.length) return tag + classes.slice(0, 2).map((c) => '.' + CSS.escape(c)).join('');
    return tag;
  }

  function isAnchor(el) {
    return !!el.id || el.localName.includes('-');
  }

  function buildCandidates(el) {
    const out = [];
    const seen = new Set();
    const add = (sel) => {
      if (!sel || seen.has(sel) || !validSelector(sel)) return;
      seen.add(sel);
      let count = 0;
      try { count = document.querySelectorAll(sel).length; } catch (e) { return; }
      if (count) out.push({ sel, count });
    };

    const self = ownSelector(el);
    add(self);

    // nearest anchor ancestor + the element itself
    let anc = el.parentElement;
    let depth = 0;
    while (anc && anc !== document.body && depth < 12) {
      if (isAnchor(anc)) {
        add(`${ownSelector(anc)} ${self}`);
        let anc2 = anc.parentElement;
        while (anc2 && anc2 !== document.body && !isAnchor(anc2)) anc2 = anc2.parentElement;
        if (anc2 && anc2 !== document.body) add(`${ownSelector(anc2)} ${ownSelector(anc)} ${self}`);
        break;
      }
      anc = anc.parentElement;
      depth++;
    }

    // ancestors on their own, to hide a whole block
    let p = el.parentElement;
    let n = 0;
    while (p && p !== document.body && n < 7) {
      add(ownSelector(p));
      p = p.parentElement;
      n++;
    }
    return out;
  }

  function startPicker() {
    if (picker || !S) return;
    const style = document.createElement('style');
    style.id = 'mytube-pick-style';
    style.textContent = PICK_CSS;
    const box = document.createElement('div');
    box.id = 'mytube-pick-box';
    const panel = document.createElement('div');
    panel.id = 'mytube-pick-panel';
    // No innerHTML: YouTube enforces Trusted Types.
    panel.append(
      h('div', 'mt-head', 'MyTube: hover and click an element'),
      h('div', 'mt-sub', 'Esc cancels. After clicking, pick what to hide.'),
      h('div', 'mt-list'),
      h('div', 'mt-foot', null, [h('button', '', 'Pick another', null, { act: 'again' }), h('button', '', 'Close', null, { act: 'close' })])
    );
    document.documentElement.append(style, box, panel);
    picker = { style, box, panel, target: null, frozen: false, preview: null };

    panel.addEventListener('click', onPanelClick);
    panel.addEventListener('mouseover', onPanelHover);
    panel.addEventListener('mouseout', clearPreview);
    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
  }

  function stopPicker() {
    if (!picker) return;
    clearPreview();
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true);
    picker.style.remove();
    picker.box.remove();
    picker.panel.remove();
    picker = null;
  }

  function highlight(el) {
    if (!el || !picker) return;
    picker.target = el;
    const r = el.getBoundingClientRect();
    Object.assign(picker.box.style, {
      left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px',
    });
  }

  function onMove(e) {
    if (!picker || picker.frozen || picker.panel.contains(e.target)) return;
    highlight(e.target);
  }

  function onClick(e) {
    if (!picker || picker.panel.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    if (picker.frozen) return;
    picker.frozen = true;
    showCandidates(picker.target || e.target);
  }

  function onKey(e) {
    if (!picker) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      stopPicker();
    }
  }

  function showCandidates(el) {
    const list = picker.panel.querySelector('.mt-list');
    const items = buildCandidates(el);
    list.replaceChildren(
      ...(items.length
        ? items.map((it) => h('div', 'mt-item', null, [h('span', 'mt-sel', it.sel), h('span', 'mt-count', '× ' + it.count)], { sel: it.sel }))
        : [h('div', 'mt-sub', 'Could not build a selector for this element.')])
    );
  }

  function onPanelHover(e) {
    const item = e.target.closest('.mt-item');
    if (!item) return;
    clearPreview();
    const st = document.createElement('style');
    st.id = 'mytube-pick-preview';
    st.textContent = `${item.dataset.sel}{outline:3px dashed #ffb400!important;outline-offset:-3px}`;
    document.documentElement.appendChild(st);
    picker.preview = st;
  }

  function clearPreview() {
    if (picker && picker.preview) {
      picker.preview.remove();
      picker.preview = null;
    }
  }

  async function onPanelClick(e) {
    const btn = e.target.closest('button[data-act]');
    if (btn) {
      if (btn.dataset.act === 'close') stopPicker();
      else {
        picker.frozen = false;
        clearPreview();
        picker.panel.querySelector('.mt-list').replaceChildren();
      }
      return;
    }
    const item = e.target.closest('.mt-item');
    if (!item) return;
    const selector = item.dataset.sel;
    const s = await mytubeLoad();
    s.custom.push({ id: mytubeId(), label: selector, selector, enabled: true });
    await mytubeSave(s);
    stopPicker();
    toast('Hidden. Undo in MyTube options → Custom elements.');
  }

  function toast(text) {
    const t = document.createElement('div');
    t.id = 'mytube-pick-toast';
    t.textContent = text;
    document.documentElement.appendChild(t);
    setTimeout(() => t.remove(), 3500);
  }

  // Tiny element builder: tag, class, text, children, data attributes.
  function h(tag, cls, text, children, data) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    if (children) el.append(...children);
    if (data) for (const [k, v] of Object.entries(data)) el.dataset[k] = v;
    return el;
  }
})();
