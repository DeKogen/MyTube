// Options preview with schematic YouTube pages whose parts
// react to toggles, plus a quality rule simulator, recommendation sample cards and a
// SponsorBlock bar. Elements carry data-t="<toggle id>" and get .hidden / .peek classes.

const MYTUBE_PREVIEW = (() => {
  let screen = null;
  let scene = '';
  let S = null;
  let profile = null;
  const built = {};
  let peeked = null;
  const sim = { playerHeight: 620, fullscreen: false, saveData: false, effectiveType: '4g', hour: 14 };

  function h(tag, cls, text, children, attrs) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined && text !== null) el.textContent = text;
    if (children) el.append(...children.filter(Boolean));
    if (attrs) for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  }
  const t = (id, tag, cls, text, children) => h(tag, cls, text, children, { 'data-t': id });

  // ---------- pieces ----------
  function head(mini) {
    return h('div', 'yt-head', null, [
      h('span', 'yt-logo', null, [h('i'), h('b', null, 'YouTube')]),
      h('span', 'yt-search', 'Search'),
      t('voice', 'span', 'yt-ico', '🎤'),
      t('create', 'span', 'yt-ico', '＋ Create'),
      t('notifications', 'span', 'yt-ico', '🔔'),
      h('span', 'yt-avatar'),
    ]);
  }

  function guide() {
    return t('guide', 'div', 'yt-guide', null, [
      h('div', 'yt-gi on', 'Home'),
      t('shorts-nav', 'div', 'yt-gi', 'Shorts'),
      h('div', 'yt-gi', 'Subscriptions'),
      t('guide-explore', 'div', 'yt-gsec', null, [h('b', null, 'Explore'), h('div', 'yt-gi', 'Trending'), h('div', 'yt-gi', 'Music'), h('div', 'yt-gi', 'Gaming')]),
      t('guide-more', 'div', 'yt-gsec', null, [h('b', null, 'More from YouTube'), h('div', 'yt-gi', 'Premium'), h('div', 'yt-gi', 'Studio'), h('div', 'yt-gi', 'Music'), h('div', 'yt-gi', 'Kids')]),
      t('guide-extra', 'div', 'yt-gsec', null, [h('div', 'yt-gi', 'Settings'), h('div', 'yt-gi', 'Help'), h('div', 'yt-gi', 'Send feedback')]),
    ]);
  }

  function card(o) {
    const thumb = h('div', 'yt-thumb frame frame-' + o.frame, null, [
      o.dur ? h('span', 'yt-dur', o.dur) : null,
      o.badge ? h('span', 'yt-tbadge ' + (o.badgeCls || ''), o.badge) : null,
      o.progress ? h('span', 'yt-prog', null, [h('i', null, null, null, { style: `width:${o.progress}%` })]) : null,
      t('hover-preview', 'span', 'yt-hover', '▶ preview'),
    ]);
    const el = t(o.t || '', 'div', 'yt-card' + (o.short ? ' short' : ''), null, [
      thumb,
      h('div', 'yt-cbody', null, [
        t('thumb-avatars', 'span', 'yt-cav'),
        h('div', 'yt-ctext', null, [
          h('div', 'yt-ctitle', o.title),
          h('div', 'yt-cmeta', null, [h('span', null, o.ch), t('thumb-meta', 'span', null, o.meta || '12K views · 2 days ago'), o.nbadge ? t('thumb-badges', 'span', 'yt-nb', o.nbadge) : null]),
        ]),
        t('thumb-menu', 'span', 'yt-menu', '⋮'),
      ]),
    ]);
    if (!o.t) el.removeAttribute('data-t');
    return el;
  }

  // ---------- scenes ----------
  function sceneHome() {
    const grid = t('home-feed', 'div', 'yt-grid', null, [
      card({ frame: 'server', title: 'Building a home NAS from old parts', ch: 'TechCraft', dur: '45:12', nbadge: 'New' }),
      card({ frame: 'arches', title: 'Rome: how aqueducts actually worked', ch: 'History Lab', dur: '28:40', progress: 95 }),
      card({ frame: 'tape', title: 'Restoring a reel-to-reel recorder', ch: 'Tape Room', dur: '17:36' }),
      card({ frame: 'studio', title: 'Live: Q&A with subscribers', ch: 'Studio', badge: 'LIVE', badgeCls: 'live', meta: '1.2K watching', t: 'live-items' }),
      card({ frame: 'cinema', title: 'Premiere: the big reveal', ch: 'Channel', badge: 'Premiere', meta: 'Scheduled for tomorrow', t: 'upcoming' }),
      card({ frame: 'synth', title: 'Members-only stream recap', ch: 'Club', dur: '20:01', meta: 'Members only', t: 'members-only' }),
      card({ frame: 'vinyl', title: 'Mix – chill beats', ch: 'YouTube', badge: 'Mix', meta: 'Updated today', t: 'mixes' }),
      card({ frame: 'forest', title: 'Stream recording: night session', ch: 'Studio', dur: '3:12:08', meta: 'Streamed 2 days ago', t: 'stream-vods' }),
      card({ frame: 'climb', title: 'Quick tip #42', ch: 'Shorts', badge: 'SHORTS', short: true, t: 'shorts-items' }),
      t('ads-ui', 'div', 'yt-card yt-ad', null, [h('div', 'yt-thumb ad', 'Ad'), h('div', 'yt-ctext', null, [h('div', 'yt-ctitle', 'Sponsored: Best VPN 2026'), h('div', 'yt-cmeta', 'Sponsored')])]),
      t('feed-posts', 'div', 'yt-card yt-post', null, [h('div', 'yt-ctitle', 'Community post'), h('div', 'yt-cmeta', '“Which video next? Vote below.”')]),
    ]);
    const shelves = t('feed-shelves', 'div', 'yt-shelves', null, [
      t('shorts-shelf', 'div', 'yt-shelf', null, [h('b', null, 'Shorts'), h('div', 'yt-shelf-row', null, [1, 2, 3, 4, 5].map(() => h('div', 'yt-short')))]),
      h('div', 'yt-shelf', null, [h('b', null, 'Breaking news'), h('div', 'yt-shelf-row', null, [1, 2, 3].map(() => h('div', 'yt-shelf-card')))]),
    ]);
    const main = h('div', 'yt-main', null, [
      t('promo', 'div', 'yt-banner', 'Try YouTube Premium — 1 month free'),
      t('feed-chips', 'div', 'yt-chips', null, ['All', 'Music', 'Gaming', 'Live', 'News', 'Mixes'].map((c, i) => h('span', 'yt-chip' + (i ? '' : ' on'), c))),
      grid,
      shelves,
      t('surveys', 'div', 'yt-survey', 'How satisfied are you with your recommendations? ☆☆☆☆☆'),
    ]);
    return h('div', 'yt', null, [
      head(),
      h('div', 'yt-body', null, [guide(), main]),
      h('div', 'yt-notes', null, [
        t('whole-rows', 'span', 'yt-note', 'whole rows'),
        t('replay-frames', 'span', 'yt-note', 'video frame thumbnails'),
        t('home-redirect', 'span', 'yt-note', 'youtube.com → /feed/subscriptions'),
        t('shorts-redirect', 'span', 'yt-note', '/shorts/ID → /watch?v=ID'),
      ]),
    ]);
  }

  function sceneWatch() {
    const player = h('div', 'yt-playerwrap', null, [
      t('cinematics', 'div', 'yt-cine'),
      h('div', 'yt-player', null, [
        h('div', 'yt-video frame frame-server', null, [
          t('watermark', 'span', 'yt-wm', 'CH'),
          t('cards', 'span', 'yt-icard', 'i'),
          t('paid-overlay', 'span', 'yt-paid', 'Includes paid promotion'),
          t('suggested-action', 'span', 'yt-sugg', 'Try searching with your voice'),
          t('pause-overlay', 'div', 'yt-pause', null, [h('b', null, 'More videos'), h('div', 'yt-pause-row', null, [1, 2, 3].map(() => h('div', 'yt-pause-card')))]),
          t('endscreen', 'div', 'yt-end', null, [h('div', 'yt-end-grid', null, [1, 2, 3, 4, 5, 6].map(() => h('div', 'yt-end-card'))), h('span', 'yt-end-ce', 'Subscribe')]),
          t('upnext', 'div', 'yt-upnext', null, [h('b', null, 'Up next in 5'), h('div', 'yt-upnext-card')]),
        ]),
        h('div', 'yt-ctrls', null, [
          h('span', null, '▶'),
          t('next-button', 'span', null, '⏭'),
          h('span', 'yt-time', '3:21 / 45:12'),
          h('span', 'yt-bar', null, [h('i')]),
          t('autoplay-off', 'span', 'yt-auton', 'autoplay off'),
          h('span', null, '⚙'),
          t('miniplayer-button', 'span', null, '▭'),
          h('span', null, '⛶'),
        ]),
      ]),
    ]);
    const primary = h('div', 'yt-primary', null, [
      player,
      h('div', 'yt-vtitle', 'Building a home NAS from old parts'),
      h('div', 'yt-owner', null, [
        h('span', 'yt-cav'), h('b', null, 'TechCraft'), h('span', 'yt-sub', 'Subscribe'), t('join-button', 'span', 'yt-join', 'Join'),
        h('span', 'yt-act', '👍 12K'), h('span', 'yt-act', 'Share'),
        t('extra-buttons', 'span', 'yt-acts', null, [h('span', 'yt-act', 'Download'), h('span', 'yt-act', 'Clip'), h('span', 'yt-act', 'Thanks'), h('span', 'yt-act', 'Save')]),
      ]),
      t('merch', 'div', 'yt-merch', null, [h('b', null, 'Merch'), h('span', 'yt-merch-item'), h('span', 'yt-merch-item'), h('span', 'yt-merch-item')]),
      t('desc-rows', 'div', 'yt-descrow', '🎮 Minecraft · 2011 · Browse game'),
      h('div', 'yt-desc', '120K views · 3 days ago · In this video we build…'),
    ]);
    const secondary = t('secondary', 'div', 'yt-secondary', null, [
      t('live-chat', 'div', 'yt-chat', null, [h('b', null, 'Live chat'), h('div', 'yt-chat-line', 'user1: hi'), h('div', 'yt-chat-line', 'user2: 🔥🔥'), h('div', 'yt-chat-line', 'user3: first')]),
      t('related', 'div', 'yt-related', null, [
        ['Repairing a vintage synth', 'Bench Notes', '1:02:33', 'synth'],
        ['Top 10 FAILS 💀', 'Viral Hub', '1:45', 'climb'],
        ['Rome: aqueducts', 'History Lab', '28:40', 'arches'],
        ['Night session (stream)', 'Studio', '3:12:08', 'tape'],
      ].map(([a, b, d, frame]) => h('div', 'yt-compact', null, [h('div', 'yt-thumb frame frame-' + frame, null, [h('span', 'yt-dur', d)]), h('div', 'yt-ctext', null, [h('div', 'yt-ctitle', a), h('div', 'yt-cmeta', b)])]))),
      t('ads-ui', 'div', 'yt-companion', 'Ad · Companion banner'),
    ]);
    return h('div', 'yt', null, [
      head(),
      h('div', 'yt-body', null, [t('guide-mini', 'div', 'yt-mini', null, ['⌂', '▶', '▤'].map((c) => h('div', 'yt-mi', c))), h('div', 'yt-watch', null, [primary, secondary])]),
      h('div', 'yt-notes', null, [t('secondary-auto', 'span', 'yt-note', 'empty right column collapses'), t('center-primary', 'span', 'yt-note', 'video column centered')]),
    ]);
  }

  function sceneComments() {
    const comment = (name, text, badge, replies) => h('div', 'yt-comment', null, [
      t('c-avatars', 'span', 'yt-cav'),
      h('div', 'yt-ctext', null, [
        h('div', 'yt-cname', null, [h('b', null, name), badge ? t('c-badges', 'span', 'yt-cbadge', badge) : null, h('span', 'yt-cmeta', ' · 2 days ago')]),
        h('div', 'yt-cbody-text', text),
        t('c-actions', 'div', 'yt-cact', null, [h('span', null, '👍 42'), h('span', null, '👎'), h('span', null, 'Reply')]),
        replies ? t('c-replies', 'div', 'yt-creplies', `▾ ${replies} replies`) : null,
      ]),
    ]);
    return h('div', 'yt', null, [
      head(),
      h('div', 'yt-body', null, [
        t('comments', 'div', 'yt-comments', null, [
          h('div', 'yt-chead', null, [h('b', null, '1,234 Comments'), t('c-sort', 'span', 'yt-csort', '☰ Sort by')]),
          t('c-simplebox', 'div', 'yt-simplebox', null, [t('c-avatars', 'span', 'yt-cav'), h('span', 'yt-sbox', 'Add a comment…')]),
          comment('@maker', 'Great build, the cable management at 12:40 saved me.', '✓', 3),
          comment('@author', 'Thanks! Part 2 is coming.', '♥ by creator', 0),
          comment('@someone', 'first', '', 12),
        ]),
      ]),
    ]);
  }

  // ---------- quality simulator ----------
  const HEIGHT = { tiny: 144, small: 240, medium: 360, large: 480, hd720: 720, hd1080: 1080, hd1440: 1440, hd2160: 2160, hd2880: 2880, highres: 4320 };
  const LEVELS = ['tiny', 'small', 'medium', 'large', 'hd720', 'hd1080', 'hd1440', 'hd2160'];

  function cmp(actual, op, raw) {
    if (actual === null || actual === undefined) return false;
    let v = raw;
    if (typeof actual === 'boolean') v = raw === true || raw === 1 || String(raw).trim().toLowerCase() === 'true' || String(raw) === '1';
    else if (typeof actual === 'number') { v = Number(raw); if (Number.isNaN(v)) return false; }
    else v = String(raw);
    switch (op) {
      case '<': return actual < v; case '<=': return actual <= v; case '>': return actual > v;
      case '>=': return actual >= v; case '=': return actual === v; case '!=': return actual !== v;
      default: return false;
    }
  }

  function simulateQuality() {
    const q = S.quality;
    const c = {
      playerHeight: sim.fullscreen ? 1080 : sim.playerHeight, playerWidth: Math.round((sim.fullscreen ? 1080 : sim.playerHeight) * 16 / 9),
      dpr: 1, windowWidth: 1920, windowHeight: 1040, screenWidth: 1920, screenHeight: 1080,
      fullscreen: sim.fullscreen, theater: false, pip: false, downlink: 10, effectiveType: sim.effectiveType,
      saveData: sim.saveData, speedMbps: null, hour: sim.hour, live: false, maxAvailable: 2160,
    };
    let target = q.fallback || 'hd1080';
    let rule = 'default';
    if (q.enabled) {
      for (const r of q.rules) {
        if (!r.enabled) continue;
        if ((r.when || []).every((w) => cmp(c[w.key], w.op, w.value))) { target = r.quality; rule = r.name || '(unnamed)'; break; }
      }
    } else rule = 'quality management off';
    let level = target;
    if (target === 'fit') level = LEVELS.find((l) => HEIGHT[l] >= c.playerHeight * c.dpr) || 'hd2160';
    else if (target === 'max') level = 'hd2160';
    const label = level === 'auto' ? 'auto' : (HEIGHT[level] ? HEIGHT[level] + 'p' : level);
    return { rule, target, label, c };
  }

  function sceneQuality() {
    const root = h('div', 'yt yt-q', null, [
      head(),
      h('div', 'yt-body', null, [h('div', 'yt-primary', null, [
        h('div', 'yt-player sim', null, [h('div', 'yt-video frame frame-server', null, [h('span', 'yt-qbadge', '1080p'), h('span', 'yt-qrule', 'rule')]), h('div', 'yt-ctrls', null, [h('span', null, '▶'), h('span', 'yt-bar', null, [h('i')]), h('span', null, '⚙'), h('span', null, '⛶')])]),
        h('div', 'yt-vtitle', 'Building a home NAS from old parts'),
      ])]),
      h('div', 'yt-sim', null, [
        h('label', null, null, [h('span', null, 'Player height'), h('input', null, null, null, { type: 'range', min: 200, max: 1100, step: 10, value: sim.playerHeight, 'data-sim': 'playerHeight' }), h('b', 'sim-h', sim.playerHeight + ' px')]),
        h('label', null, null, [h('input', null, null, null, { type: 'checkbox', 'data-sim': 'fullscreen' }), h('span', null, 'fullscreen')]),
        h('label', null, null, [h('input', null, null, null, { type: 'checkbox', 'data-sim': 'saveData' }), h('span', null, 'data saver')]),
        h('label', null, null, [h('span', null, 'network'), h('select', null, null, ['4g', '3g', '2g', 'slow-2g'].map((v) => h('option', null, v, null, { value: v })), { 'data-sim': 'effectiveType' })]),
        h('label', null, null, [h('span', null, 'hour'), h('input', null, null, null, { type: 'number', min: 0, max: 23, value: sim.hour, 'data-sim': 'hour' })]),
      ]),
    ]);
    root.addEventListener('input', (e) => {
      const k = e.target.dataset.sim;
      if (!k) return;
      if (e.target.type === 'checkbox') sim[k] = e.target.checked;
      else if (e.target.type === 'range' || e.target.type === 'number') sim[k] = Number(e.target.value);
      else sim[k] = e.target.value;
      updateQuality();
    });
    return root;
  }

  function updateQuality() {
    const root = built.quality;
    if (!root || !S) return;
    const r = simulateQuality();
    root.querySelector('.yt-qbadge').textContent = r.label;
    root.querySelector('.yt-qrule').textContent = r.rule + (r.target === 'fit' || r.target === 'max' ? ` (${r.target})` : '');
    root.querySelector('.sim-h').textContent = sim.playerHeight + ' px';
    const player = root.querySelector('.yt-player.sim');
    const scale = sim.fullscreen ? 1 : Math.max(0.45, Math.min(1, sim.playerHeight / 1100));
    player.style.width = Math.round(scale * 100) + '%';
    player.classList.toggle('fs', sim.fullscreen);
  }

  // ---------- recommendations sample ----------
  const SAMPLE = [
    { frame: 'server', title: 'Building a home NAS from old parts', channelName: 'TechCraft', channelKey: '@techcraft', duration: 2712, views: 120000, ageDays: 3 },
    { frame: 'cinema', title: 'SHOCKING!!! YOU WON\'T BELIEVE THIS 😱😱', channelName: 'Drama Daily', channelKey: '@dramadaily', duration: 481, views: 2100000, ageDays: 1 },
    { frame: 'synth', title: 'Repairing a vintage synthesizer', channelName: 'Bench Notes', channelKey: '@benchnotes', duration: 3753, views: 34000, ageDays: 14 },
    { frame: 'game', title: 'Valorant ranked gameplay clip', channelName: 'Round Clips', channelKey: '@roundclips', duration: 38, views: 1200, ageDays: 2 },
    { frame: 'studio', title: 'The producer walks out | Podcast clip', channelName: 'On the Air', channelKey: '@ontheair', duration: 43, views: 48000, ageDays: 4 },
    { frame: 'climb', title: 'Top 10 FAILS 💀 (not clickbait)', channelName: 'Viral Hub', channelKey: '@viralhub', duration: 105, views: 5000000, ageDays: 0.25 },
    { frame: 'arches', title: 'Rome: how aqueducts actually worked', channelName: 'History Lab', channelKey: '@historylab', duration: 1720, views: 410000, ageDays: 400, watchedPct: 95, vote: 'want' },
    { frame: 'tape', title: 'Live: chatting with subscribers', channelName: 'Studio', channelKey: '@studio', duration: null, views: 1200, ageDays: 0, live: true },
    { frame: 'forest', title: 'I QUIT. here\'s why.', channelName: 'Vlog', channelKey: '@vlog', duration: 720, views: 800000, ageDays: 2 },
    { frame: 'vinyl', title: 'Reaction to the new trailer', channelName: 'React Bros', channelKey: '@reactbros', duration: 950, views: 60000, ageDays: 5 },
  ];
  function sceneRecs() {
    return h('div', 'sample-list');
  }

  function updateRecs() {
    const list = built.recs;
    if (!list || !S) return;
    const r = S.recs;
    const willFilter = S.enabled && r.enabled && r.pages.home;
    const mix = willFilter && r.onlyPositive.home && MYTUBE_RECS.gateReady(r, profile, 'home') ? MYTUBE_RECS.newMix() : null;
    const open = new Set(Array.from(list.querySelectorAll('details[open]'), item => item.dataset.title));
    const samples = SAMPLE.map(c => {
      const result = MYTUBE_RECS.scoreWith(r, c, 'home', profile);
      const vote = c.vote ? {vote:c.vote} : null;
      const {state, note} = willFilter ? MYTUBE_RECS.feedDecision(r, result, 'home', c, vote, '', mix) : {state:'', note:''};
      const reasons = willFilter ? [...new Set([note, ...result.why].filter(Boolean))] : ['Home filtering is off.'];
      if (!reasons.length) reasons.push('No scoring rule matched.');
      const score = result.total;
      const scoreLabel = score > 0 ? '+' + score : String(score);
      const item = h('details', 'sample' + (state === 'hide' ? ' is-hidden' : ''), null, [
        h('summary', '', null, [
          h('span', 'sample-thumb frame frame-' + c.frame, null, null, {'aria-hidden':'true'}),
          h('strong', '', c.title), h('span', 'sample-channel', c.channelName),
          h('span', 'sample-state', state === 'hide' ? 'Hidden' : state === 'dim' ? 'Dimmed' : 'Shown'),
        ]),
        h('ul', '', null, (willFilter ? ['Score ' + scoreLabel, ...reasons] : reasons).map(why => h('li', '', why))),
      ]);
      item.dataset.title = c.title;
      item.open = open.has(c.title);
      return {item, score};
    });
    if (r.sort && willFilter) samples.sort((a,b) => b.score - a.score);
    list.replaceChildren(...samples.map(entry => entry.item));
  }

  // ---------- SponsorBlock ----------
  const SB_COLORS = { sponsor: '#00d400', selfpromo: '#ffff00', interaction: '#cc00ff', intro: '#00ffff', outro: '#0202ed', preview: '#008fd6', music_offtopic: '#ff9900', filler: '#7300ff' };
  const SB_SEG = [['intro', 0, 4], ['preview', 5, 8], ['sponsor', 20, 28], ['filler', 35, 40], ['interaction', 50, 52], ['music_offtopic', 60, 66], ['outro', 90, 93], ['selfpromo', 93, 100]];
  const SB_ICON = { skip: '⏭', mute: '🔇', mark: '', off: '' };

  function sceneSb() {
    return h('div', 'yt yt-sb', null, [
      head(),
      h('div', 'yt-body', null, [h('div', 'yt-primary', null, [
        h('div', 'yt-player', null, [
          h('div', 'yt-video frame frame-server', null, [h('div', 'yt-toast', null, [h('span', null, 'Skipped: sponsor'), h('b', null, 'Undo')])]),
          h('div', 'yt-ctrls', null, [h('span', null, '▶'), h('span', 'yt-bar sb', null, [h('i'), h('span', 'yt-segs')]), h('span', 'yt-time', '3:21 / 45:12')]),
        ]),
        h('div', 'yt-legend'),
      ])]),
    ]);
  }

  function updateSb() {
    const root = built.sb;
    if (!root || !S) return;
    const sb = S.sponsorblock;
    const segs = root.querySelector('.yt-segs');
    const legend = root.querySelector('.yt-legend');
    segs.replaceChildren();
    legend.replaceChildren();
    root.querySelector('.yt-toast').style.display = sb.enabled && sb.toast ? '' : 'none';
    for (const [cat, a, b] of SB_SEG) {
      const mode = sb.enabled ? sb.categories[cat] : 'off';
      if (mode === 'off') continue;
      const seg = h('span', 'yt-seg ' + mode, null, null, { style: `left:${a}%;width:${b - a}%;background:${SB_COLORS[cat]}` });
      if (!sb.showMarkers && mode === 'mark') seg.style.opacity = '0';
      if (!sb.showMarkers) seg.classList.add('nomark');
      segs.appendChild(seg);
      legend.appendChild(h('span', 'yt-lg', null, [h('i', null, null, null, { style: `background:${SB_COLORS[cat]}` }), h('span', null, `${cat.replace('_', ' ')} ${SB_ICON[mode]}`)]));
    }
    if (!segs.children.length) legend.appendChild(h('span', 'yt-lg', sb.enabled ? 'no categories enabled' : 'SponsorBlock off'));
  }

  // ---------- state ----------
  function applyToggles() {
    if (!S) return;
    const root = built[scene];
    if (!root) return;
    const tg = S.toggles;
    for (const el of root.querySelectorAll('[data-t]')) {
      const id = el.dataset.t;
      const item = MYTUBE_REGISTRY.find((it) => it.id === id);
      if (!item) continue;
      let on = !!tg[id] && S.enabled;
      if (on && item.requires && !item.requires.every((r) => tg[r])) on = false;
      if (item.action || el.classList.contains('yt-note')) {
        // behavioural and layout toggles are shown as notes, highlighted when on
        el.classList.toggle('note-on', on);
        el.classList.remove('hidden');
        continue;
      }
      el.classList.toggle('hidden', on);
    }
    const watch = root.querySelector('.yt-watch');
    if (watch) watch.classList.toggle('centered', !!tg['center-primary'] && S.enabled);
    if (peeked) { const id = peeked; peeked = null; peek(id); }
  }

  function build(name) {
    if (built[name]) return built[name];
    const b = { home: sceneHome, watch: sceneWatch, comments: sceneComments, quality: sceneQuality, recs: sceneRecs, sb: sceneSb }[name];
    built[name] = b ? b() : h('div', 'yt', 'no preview');
    return built[name];
  }

  function show(name) {
    if (!screen) return;
    if (name === scene && screen.firstChild) { update(); return; }
    scene = name;
    screen.replaceChildren(build(name));
    screen.dataset.scene = name;
    update();
  }

  function update(settings, prof) {
    if (settings) S = settings;
    if (prof !== undefined) profile = prof;
    if (!S || !screen) return;
    screen.classList.toggle('grayscale', S.enabled && S.toggles.grayscale);
    if (scene === 'quality') updateQuality();
    else if (scene === 'recs') updateRecs();
    else if (scene === 'sb') updateSb();
    else applyToggles();
  }

  // Highlights a toggle's elements; hidden ones (and hidden ancestors) are shown while peeking.
  function peek(id) {
    if (!screen) return;
    const root = built[scene];
    if (!root) return;
    if (peeked) {
      for (const el of root.querySelectorAll('.peek, .lift')) el.classList.remove('peek', 'lift');
      peeked = null;
      applyToggles();
    }
    peeked = id;
    if (!id) return;
    for (const el of root.querySelectorAll(`[data-t="${id}"]`)) {
      el.classList.add('peek');
      el.classList.remove('hidden');
      let p = el.parentElement;
      while (p && p !== root) {
        if (p.classList.contains('hidden')) { p.classList.remove('hidden'); p.classList.add('lift'); }
        p = p.parentElement;
      }
    }
  }

  function setGhost(on) {
    if (screen) screen.classList.toggle('ghost', !!on);
  }

  function init(el, settings) {
    screen = el;
    S = settings;
  }

  return { init, show, update, peek, setGhost };
})();
