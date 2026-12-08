// Shared settings helpers: defaults, merge, load, save.
// Used by content.js, options, popup and background (via importScripts).

const MYTUBE_SETTINGS_VERSION = 15;
const MYTUBE_LESS_SIMILAR = 'feedback:less-similar';
const MYTUBE_OPS = ['<', '<=', '>', '>=', '=', '!='];
const MYTUBE_AI_PROFILE = /^[a-z0-9][a-z0-9_-]{0,31}$/;

async function mytubeProfilePause(profile) {
  const key = 'mytubeAiPause:' + profile;
  const [local, session] = await Promise.all([chrome.storage.local.get(key), chrome.storage.session.get(key)]);
  // Limits used to live in session storage. Honor either record during upgrades.
  return [local[key], session[key]].filter(p => ['limit', 'rate'].includes(p?.code) && p.retryAt > Date.now())
    .sort((a, b) => b.retryAt - a.retryAt)[0] || null;
}

function mytubeFeedRoute(pathname) {
  return !/^\/(watch|watch_popup|shorts|live|embed|clip|playlist|feed\/(history|library|playlists|you|downloads))(?:\/|$)/.test(pathname);
}

// On YouTube SPA navigation, MessageSender.url can still point to the first
// document while its top-level tab already has the current watch or feed URL.
function mytubeSenderPage(sender) {
  const youtube = 'https://www.youtube.com/';
  if (sender.frameId !== 0 || !sender.url?.startsWith(youtube)) return null;
  const current = sender.tab?.url || sender.url;
  return current.startsWith(youtube) ? new URL(current) : null;
}

function mytubeId() {
  return 'c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

// Explicit feed choices (including an undo) survive the rolling watch-history
// window so an old recommendation or a synced device cannot resurrect a dismissal.
function mytubeTrimHistory(entries) {
  const limit = 3000;
  if (entries.length <= limit) return entries;
  entries.sort((a, b) => (a.at || 0) - (b.at || 0));
  return entries.filter((h, i) => i >= entries.length - limit || h.vote || h.feedbackAt || h.visualCorrections?.length);
}

function mytubeDefaults() {
  const toggles = {};
  for (const it of MYTUBE_REGISTRY) toggles[it.id] = !!it.def;
  return {
    app: 'mytube',
    version: MYTUBE_SETTINGS_VERSION,
    savedAt: 0,
    enabled: true,
    toggles,
    custom: [],
    quality: {
      enabled: true,
      fallback: 'hd1080',
      reapplyOnResize: true,
      respectManual: true,
      rules: [
        { enabled: true, name: 'Browser data saver', quality: 'medium',
          when: [{ key: 'saveData', op: '=', value: 'true' }] },
        { enabled: true, name: 'Browser reports 2g/3g', quality: 'hd720',
          when: [{ key: 'effectiveType', op: '!=', value: '4g' }] },
        { enabled: true, name: 'Fullscreen: fit screen resolution', quality: 'fit',
          when: [{ key: 'fullscreen', op: '=', value: 'true' }] },
        { enabled: true, name: 'Small player (< 450 px)', quality: 'hd720',
          when: [{ key: 'playerHeight', op: '<', value: 450 }] },
        { enabled: false, name: 'Example: measured speed (needs probe)', quality: 'hd720',
          when: [{ key: 'speedMbps', op: '<', value: 8 }] },
        { enabled: false, name: 'Example: downlink < 1.5 (unreliable)', quality: 'medium',
          when: [{ key: 'downlink', op: '<', value: 1.5 }] },
      ],
      probe: {
        enabled: false,
        url: 'https://speed.cloudflare.com/__down?bytes=3000000',
        ttlMinutes: 10,
      },
    },
    dataset: { enabled: true },
    // Sync through a private GitHub gist (token lives in storage key syncToken, not here).
    sync: { enabled: false, gistId: '', intervalMinutes: 10, includeSettings: true },
    sponsorblock: {
      enabled: true,
      server: 'https://sponsor.ajay.app',
      showMarkers: true,
      toast: true,
      // Per-category action: skip, mute, mark (progress bar only), off (not requested).
      categories: {
        sponsor: 'skip',
        selfpromo: 'skip',
        interaction: 'skip',
        intro: 'mark',
        outro: 'mark',
        preview: 'mark',
        music_offtopic: 'skip',
        filler: 'off',
      },
    },
    recs: {
      enabled: true,
      filterMode: 'focused',
      reduceClips: true,
      ai: { enabled: false, visualEnabled: true, profile: 'default', scenario: '', minutes: 0 },
      hideBelow: -50,
      dimBelow: -15,
      sort: false,
      showScore: false,
      pages: { home: true, subs: true, search: true, related: false, channel: false, other: false },
      // Discovery: on these pages a card needs a positive score to be shown at all.
      onlyPositive: { home: true, subs: false, search: false, related: false, channel: false, other: false },
      hiddenChip: true,
      // Variety on allow-list pages: at most perChannel cards from one channel (0 = no cap),
      // and up to explore % of the feed may be neutral cards from channels not shown yet.
      perChannel: 2,
      explore: 35,
      feedback: true,
      tagBar: true,
      tags: MYTUBE_DEFAULT_TAGS.map((t) => ({ ...t })),
      cardTags: MYTUBE_DEFAULT_CARD_TAGS.map((t) => ({ ...t })),
      interests: [],
      avoid: [],
      baitWords: [
        'шок', 'вы не поверите', 'никто не ожидал', 'срочно', 'не кликбейт', 'разоблач', 'вся правда', 'уничтожил',
        'истерик', 'скандал', 'жесть', 'это конец', 'последний шанс', 'вы обязаны', 'запрещ', 'слив',
        'you won\'t believe', 'shocking', 'gone wrong', 'exposed', 'destroyed', 'insane', 'must watch', 'not clickbait',
        'goes viral', 'meltdown', 'cancelled', 'banned', 'caught', 'leaked', 'emotional', 'breaking',
      ],
      learn: { enabled: true },
      channels: {},
      rules: [
        { enabled: true, name: 'Tagged positive', score: 100,
          when: [{ key: 'tagScore', op: '>=', value: 1 }] },
        { enabled: true, name: 'Tagged negative', score: -100,
          when: [{ key: 'tagScore', op: '<=', value: -1 }] },
        { enabled: true, name: 'Channel I tag well', score: 20,
          when: [{ key: 'channelTagged', op: '>=', value: 2 }, { key: 'channelTagAvg', op: '>=', value: 1.5 }] },
        { enabled: true, name: 'Channel I tag badly', score: -25,
          when: [{ key: 'channelTagged', op: '>=', value: 2 }, { key: 'channelTagAvg', op: '<=', value: -1 }] },
        { enabled: true, name: 'Voted: want', score: 100,
          when: [{ key: 'vote', op: '=', value: 'want' }] },
        { enabled: true, name: 'Voted: more from channel', score: 100,
          when: [{ key: 'vote', op: '=', value: 'love' }] },
        { enabled: true, name: 'Voted: skip', score: -100,
          when: [{ key: 'vote', op: '=', value: 'meh' }] },
        { enabled: true, name: 'Already watched (≥ 90 %)', score: -100,
          when: [{ key: 'watchedPct', op: '>=', value: 90 }] },
        { enabled: true, name: 'Favourite channel (from history)', score: 25,
          when: [{ key: 'channelAffinity', op: '>=', value: 60 }] },
        { enabled: true, name: 'Channel I rarely finish', score: -25,
          when: [{ key: 'channelWatched', op: '>=', value: 3 }, { key: 'channelCompletion', op: '<', value: 25 }] },
        { enabled: true, name: 'Looks like what I watch (title keywords)', score: 10,
          when: [{ key: 'keywordHits', op: '>=', value: 2 }] },
        { enabled: true, name: 'Matches my interests', score: 25,
          when: [{ key: 'interestHits', op: '>=', value: 1 }] },
        { enabled: true, name: 'New channel on my interests', score: 15,
          when: [{ key: 'channelWatched', op: '=', value: 0 }, { key: 'interestHits', op: '>=', value: 1 }] },
        { enabled: true, name: 'New channel on my topics', score: 10,
          when: [{ key: 'channelWatched', op: '=', value: 0 }, { key: 'keywordHits', op: '>=', value: 2 }] },
        { enabled: true, name: 'On my avoid list', score: -100,
          when: [{ key: 'avoidHits', op: '>=', value: 1 }] },
        { enabled: true, name: 'Bait words in title', score: -30,
          when: [{ key: 'baitHits', op: '>=', value: 1 }] },
        { enabled: true, name: 'Looks like videos I bail on', score: -20,
          when: [{ key: 'regretHits', op: '>=', value: 2 }] },
        { enabled: true, name: 'Viral from a channel I never watched', score: -10,
          when: [{ key: 'channelWatched', op: '=', value: 0 }, { key: 'viewsPerDay', op: '>', value: 500000 }] },
        { enabled: true, name: 'Clickbait: ALL CAPS title', score: -20,
          when: [{ key: 'capsRatio', op: '>=', value: 0.6 }, { key: 'titleLen', op: '>=', value: 15 }] },
        { enabled: true, name: 'Clickbait: too many "!"', score: -10,
          when: [{ key: 'exclam', op: '>=', value: 2 }] },
        { enabled: false, name: 'Example: unfinished goes up', score: 15,
          when: [{ key: 'watchedPct', op: '>=', value: 5 }, { key: 'watchedPct', op: '<', value: 90 }] },
        { enabled: false, name: 'Example: shorter than 2 min', score: -20,
          when: [{ key: 'durationMin', op: '<', value: 2 }] },
        { enabled: false, name: 'Example: longer than 3 h', score: -20,
          when: [{ key: 'durationMin', op: '>', value: 180 }] },
        { enabled: false, name: 'Example: on Home, older than a year', score: -10,
          when: [{ key: 'page', op: '=', value: 'home' }, { key: 'ageDays', op: '>', value: 365 }] },
        { enabled: false, name: 'Example: under 1000 views', score: -5,
          when: [{ key: 'views', op: '<', value: 1000 }] },
        { enabled: false, name: 'Example: word in title', score: -100,
          when: [{ key: 'title', op: 'contains', value: 'reaction' }] },
      ],
    },
  };
}

const MYTUBE_RECS_OPS_ALL = MYTUBE_OPS.concat(['contains', '!contains', '~']);

// Tags for the watch page bar: weight −3…3, words = also teaches the title-word profile.
// The bar groups them by sign: what was good, neutral, what was wrong.
// words = true for tags about the topic (teach title words); false for tags about the channel's craft.
const MYTUBE_DEFAULT_TAGS = [
  // good
  { id: 'rewatch', label: 'would rewatch', weight: 3, words: true },
  { id: 'useful', label: 'learned something', weight: 2, words: true },
  { id: 'interesting', label: 'interesting', weight: 2, words: true },
  { id: 'quality', label: 'well made', weight: 2, words: false },
  { id: 'fun', label: 'fun', weight: 1, words: true },
  { id: 'calm', label: 'calm', weight: 1, words: false },
  // neutral: recorded, no effect on the score
  { id: 'background', label: 'background', weight: 0, words: false },
  // wrong
  { id: 'boring', label: 'boring', weight: -1, words: false },
  { id: 'toolong', label: 'too long / padded', weight: -1, words: false },
  { id: 'outdated', label: 'outdated', weight: -1, words: false },
  { id: 'empty', label: 'nothing new', weight: -2, words: false },
  { id: 'ads', label: 'too many ads', weight: -2, words: false },
  { id: 'slop', label: 'low effort / AI', weight: -2, words: false },
  { id: 'offtopic', label: 'not my topic', weight: -2, words: true },
  { id: 'bait', label: 'bait', weight: -3, words: true },
  { id: 'rage', label: 'rage / drama', weight: -3, words: true },
];

// Default tag sets from earlier versions, by id. An untouched set is replaced on migration.
const MYTUBE_LEGACY_TAGS = [
  ['quality', 'useful', 'interesting', 'fun', 'calm', 'boring', 'empty', 'toolong', 'bait', 'rage'],
];

// Reasons for the card bar: positive ones appear after "want", the rest after "skip".
// Same shape as the watch tags: weight adds to voteScore, words = teaches title words.
const MYTUBE_DEFAULT_CARD_TAGS = [
  // why I want it
  { id: 'topic', label: 'my topic', weight: 1, words: true },
  { id: 'curious', label: 'curious', weight: 1, words: true },
  { id: 'trusted', label: 'trusted channel', weight: 1, words: false },
  // why I skip it
  { id: 'offtopic', label: 'not my topic', weight: -2, words: true },
  { id: 'seen', label: 'seen it / know it', weight: 0, words: false },
  { id: 'notnow', label: 'not now', weight: 0, words: false },
  { id: 'toolong', label: 'too long', weight: -1, words: false },
  { id: 'tooshort', label: 'too short', weight: -1, words: false },
  { id: 'old', label: 'outdated', weight: -1, words: false },
  { id: 'repeat', label: 'same again', weight: -1, words: false },
  { id: 'slop', label: 'low effort / AI', weight: -2, words: false },
  { id: 'bait', label: 'bait', weight: -3, words: true },
  { id: 'rage', label: 'rage / drama', weight: -2, words: true },
];

function mytubeTagList(arr) {
  return arr
    .filter((t) => t && typeof t === 'object' && typeof t.id === 'string' && /^[a-z0-9_-]{1,32}$/.test(t.id))
    .map((t) => ({ id: t.id, label: typeof t.label === 'string' && t.label.trim() ? t.label.trim().slice(0, 32) : t.id,
      weight: Math.max(-3, Math.min(3, Math.round(Number(t.weight) || 0))), words: t.words === true }));
}

// Default rule sets from earlier versions, by name. Untouched sets are replaced on migration.
const MYTUBE_LEGACY_QUALITY = [
  ['Экономия трафика в браузере', 'Медленная сеть (< 1.5 Мбит/с)', 'Средняя сеть (< 4 Мбит/с)',
    'Полный экран — под разрешение экрана', 'Маленький плеер (< 450 px)', 'Пример: по замеренной скорости (нужен замер)'],
  ['Экономия трафика в браузере', 'Сеть 2g/3g по оценке браузера', 'Полный экран — под разрешение экрана',
    'Маленький плеер (< 450 px)', 'Пример: по замеренной скорости (нужен замер)', 'Пример: downlink < 1.5 (ненадёжно, см. подсказку)'],
];
const MYTUBE_LEGACY_RECS = [
  ['Уже просмотрено (≥ 90 %)', 'Любимый канал (по истории)', 'Канал, который обычно не досматриваю',
    'Похоже на то, что я смотрю (слова заголовка)', 'Кликбейт: заголовок капсом', 'Кликбейт: много «!»',
    'Пример: недосмотренное — выше', 'Пример: короче 2 минут', 'Пример: длиннее 3 часов',
    'Пример: на главной старше года', 'Пример: меньше 1000 просмотров', 'Пример: слово в заголовке'],
  ['Already watched (≥ 90 %)', 'Favourite channel (from history)', 'Channel I rarely finish',
    'Looks like what I watch (title keywords)', 'Clickbait: ALL CAPS title', 'Clickbait: too many "!"',
    'Example: unfinished goes up', 'Example: shorter than 2 min', 'Example: longer than 3 h',
    'Example: on Home, older than a year', 'Example: under 1000 views', 'Example: word in title'],
  ['Already watched (≥ 90 %)', 'Favourite channel (from history)', 'Channel I rarely finish',
    'Looks like what I watch (title keywords)', 'Matches my interests', 'New channel on my interests', 'New channel on my topics',
    'On my avoid list', 'Bait words in title', 'Looks like videos I bail on', 'Viral from a channel I never watched',
    'Clickbait: ALL CAPS title', 'Clickbait: too many "!"', 'Example: unfinished goes up', 'Example: shorter than 2 min',
    'Example: longer than 3 h', 'Example: on Home, older than a year', 'Example: under 1000 views', 'Example: word in title'],
  ['Voted: want', 'Voted: meh', 'Voted: bait', 'Already watched (≥ 90 %)', 'Favourite channel (from history)', 'Channel I rarely finish',
    'Looks like what I watch (title keywords)', 'Matches my interests', 'New channel on my interests', 'New channel on my topics',
    'On my avoid list', 'Bait words in title', 'Looks like videos I bail on', 'Viral from a channel I never watched',
    'Clickbait: ALL CAPS title', 'Clickbait: too many "!"', 'Example: unfinished goes up', 'Example: shorter than 2 min',
    'Example: longer than 3 h', 'Example: on Home, older than a year', 'Example: under 1000 views', 'Example: word in title'],
  ['Verdict: great', 'Verdict: worth it', 'Verdict: waste', 'Verdict: bait', 'Voted: want', 'Voted: meh', 'Voted: bait',
    'Already watched (≥ 90 %)', 'Favourite channel (from history)', 'Channel I rarely finish',
    'Looks like what I watch (title keywords)', 'Matches my interests', 'New channel on my interests', 'New channel on my topics',
    'On my avoid list', 'Bait words in title', 'Looks like videos I bail on', 'Viral from a channel I never watched',
    'Clickbait: ALL CAPS title', 'Clickbait: too many "!"', 'Example: unfinished goes up', 'Example: shorter than 2 min',
    'Example: longer than 3 h', 'Example: on Home, older than a year', 'Example: under 1000 views', 'Example: word in title'],
  ['Tagged positive', 'Tagged negative', 'Channel I tag well', 'Channel I tag badly', 'Voted: want', 'Voted: meh', 'Voted: bait',
    'Already watched (≥ 90 %)', 'Favourite channel (from history)', 'Channel I rarely finish',
    'Looks like what I watch (title keywords)', 'Matches my interests', 'New channel on my interests', 'New channel on my topics',
    'On my avoid list', 'Bait words in title', 'Looks like videos I bail on', 'Viral from a channel I never watched',
    'Clickbait: ALL CAPS title', 'Clickbait: too many "!"', 'Example: unfinished goes up', 'Example: shorter than 2 min',
    'Example: longer than 3 h', 'Example: on Home, older than a year', 'Example: under 1000 views', 'Example: word in title'],
  ['Tagged positive', 'Tagged negative', 'Channel I tag well', 'Channel I tag badly', 'Voted: want', 'Voted: more from channel', 'Voted: meh', 'Voted: bait',
    'Already watched (≥ 90 %)', 'Favourite channel (from history)', 'Channel I rarely finish',
    'Looks like what I watch (title keywords)', 'Matches my interests', 'New channel on my interests', 'New channel on my topics',
    'On my avoid list', 'Bait words in title', 'Looks like videos I bail on', 'Viral from a channel I never watched',
    'Clickbait: ALL CAPS title', 'Clickbait: too many "!"', 'Example: unfinished goes up', 'Example: shorter than 2 min',
    'Example: longer than 3 h', 'Example: on Home, older than a year', 'Example: under 1000 views', 'Example: word in title'],
];

function mytubeIsLegacyDefaults(rules, sets) {
  return sets.some((names) => rules.length === names.length && rules.every((r, i) => r && r.name === names[i]));
}

// Overlays stored/imported settings onto defaults. Unknown fields are dropped,
// new toggles get their def.
function mytubeMerge(stored) {
  const out = mytubeDefaults();
  if (!stored || typeof stored !== 'object') return out;

  if (typeof stored.enabled === 'boolean') out.enabled = stored.enabled;

  if (stored.toggles && typeof stored.toggles === 'object') {
    for (const id of Object.keys(out.toggles)) {
      if (typeof stored.toggles[id] === 'boolean') out.toggles[id] = stored.toggles[id];
    }
    // Migration from version < 5: live streams are hidden by default now.
    if (Number(stored.version) < 5) out.toggles['live-items'] = true;
    // Migration from version < 6: Home is the discovery feed now (scored, positive-only).
    if (Number(stored.version) < 6) { out.toggles['home-feed'] = false; out.toggles['home-redirect'] = false; }
    // Migration from version < 13: the ad-card selectors no longer include #player-ads (the
    // one YouTube detects), so the toggle is safe again; video ads are handled in player.js.
    if (Number(stored.version) < 13) { out.toggles['ads-ui'] = true; out.toggles['ads-video'] = true; }
  }

  if (Array.isArray(stored.custom)) {
    out.custom = stored.custom
      .filter((c) => c && typeof c.selector === 'string' && c.selector.trim())
      .map((c) => ({
        id: typeof c.id === 'string' && c.id ? c.id : mytubeId(),
        label: typeof c.label === 'string' && c.label ? c.label : c.selector.trim(),
        selector: c.selector.trim(),
        enabled: c.enabled !== false,
      }));
  }

  const q = stored.quality;
  if (q && typeof q === 'object') {
    const oq = out.quality;
    if (typeof q.enabled === 'boolean') oq.enabled = q.enabled;
    if (typeof q.fallback === 'string' && q.fallback) oq.fallback = q.fallback;
    if (typeof q.reapplyOnResize === 'boolean') oq.reapplyOnResize = q.reapplyOnResize;
    if (typeof q.respectManual === 'boolean') oq.respectManual = q.respectManual;
    // Migration from version < 4: earlier default sets (unreliable downlink rules, Russian names).
    // If the rules were never edited, replace them with the current defaults.
    if (Array.isArray(q.rules) && !(Number(stored.version) < 4 && mytubeIsLegacyDefaults(q.rules, MYTUBE_LEGACY_QUALITY))) {
      oq.rules = q.rules
        .filter((r) => r && typeof r === 'object')
        .map((r) => ({
          enabled: r.enabled !== false,
          name: typeof r.name === 'string' ? r.name : '',
          quality: typeof r.quality === 'string' && r.quality ? r.quality : 'hd1080',
          when: Array.isArray(r.when)
            ? r.when
                .filter((w) => w && typeof w.key === 'string')
                .map((w) => ({
                  key: w.key,
                  op: MYTUBE_OPS.includes(w.op) ? w.op : '<',
                  value: w.value === undefined || w.value === null ? '' : w.value,
                }))
            : [],
        }));
    }
    if (q.probe && typeof q.probe === 'object') {
      if (typeof q.probe.enabled === 'boolean') oq.probe.enabled = q.probe.enabled;
      if (typeof q.probe.url === 'string' && q.probe.url.trim()) oq.probe.url = q.probe.url.trim();
      const ttl = Number(q.probe.ttlMinutes);
      if (ttl > 0) oq.probe.ttlMinutes = ttl;
    }
  }

  if (stored.dataset && typeof stored.dataset === 'object' && typeof stored.dataset.enabled === 'boolean') out.dataset.enabled = stored.dataset.enabled;

  const sb = stored.sponsorblock;
  if (sb && typeof sb === 'object') {
    const o = out.sponsorblock;
    for (const k of ['enabled', 'showMarkers', 'toast']) if (typeof sb[k] === 'boolean') o[k] = sb[k];
    if (typeof sb.server === 'string' && /^https:\/\/[^/\s]+/.test(sb.server.trim())) o.server = sb.server.trim().replace(/\/+$/, '');
    if (sb.categories && typeof sb.categories === 'object') {
      for (const k of Object.keys(o.categories)) {
        if (['skip', 'mute', 'mark', 'off'].includes(sb.categories[k])) o.categories[k] = sb.categories[k];
      }
    }
  }

  const r = stored.recs;
  if (r && typeof r === 'object') {
    const o = out.recs;
    for (const k of ['enabled', 'sort', 'showScore']) if (typeof r[k] === 'boolean') o[k] = r[k];
    if (r.filterMode === 'balanced' || r.filterMode === 'focused') o.filterMode = r.filterMode;
    if (typeof r.reduceClips === 'boolean') o.reduceClips = r.reduceClips;
    for (const k of ['hideBelow', 'dimBelow']) if (Number.isFinite(Number(r[k])) && r[k] !== '' && r[k] !== null) o[k] = Number(r[k]);
    if (r.pages && typeof r.pages === 'object') {
      for (const k of Object.keys(o.pages)) if (typeof r.pages[k] === 'boolean') o.pages[k] = r.pages[k];
    }
    if (r.learn && typeof r.learn === 'object' && typeof r.learn.enabled === 'boolean') o.learn.enabled = r.learn.enabled;
    if (r.ai && typeof r.ai === 'object') {
      if (typeof r.ai.visualEnabled === 'boolean') o.ai.visualEnabled = r.ai.visualEnabled;
      if (typeof r.ai.profile === 'string' && MYTUBE_AI_PROFILE.test(r.ai.profile)) {
        o.ai.profile = r.ai.profile;
        o.ai.enabled = r.ai.enabled === true;
      }
      if (typeof r.ai.scenario === 'string') o.ai.scenario = r.ai.scenario.slice(0, 600);
      if (Number.isFinite(r.ai.minutes)) o.ai.minutes = Math.max(0, Math.min(1440, Math.round(r.ai.minutes)));
    }
    if (r.onlyPositive && typeof r.onlyPositive === 'object') {
      for (const k of Object.keys(o.onlyPositive)) if (typeof r.onlyPositive[k] === 'boolean') o.onlyPositive[k] = r.onlyPositive[k];
    }
    for (const k of ['hiddenChip', 'feedback', 'tagBar']) if (typeof r[k] === 'boolean') o[k] = r[k];
    if (Number.isFinite(Number(r.perChannel)) && r.perChannel !== '' && r.perChannel !== null) o.perChannel = Math.max(0, Math.round(Number(r.perChannel)));
    if (Number.isFinite(Number(r.explore)) && r.explore !== '' && r.explore !== null) o.explore = Math.min(100, Math.max(0, Math.round(Number(r.explore))));
    if (typeof r.verdictBar === 'boolean') o.tagBar = r.verdictBar;
    // Migration from version < 10: a never-edited tag set is replaced with the current defaults.
    const legacyTags = Number(stored.version) < 10 && Array.isArray(r.tags)
      && MYTUBE_LEGACY_TAGS.some((ids) => r.tags.length === ids.length && r.tags.every((t, i) => t && t.id === ids[i]));
    if (Array.isArray(r.tags) && !legacyTags) { const tags = mytubeTagList(r.tags); if (tags.length) o.tags = tags; }
    if (Array.isArray(r.cardTags)) { const tags = mytubeTagList(r.cardTags); if (tags.length) o.cardTags = tags; }
    for (const k of ['interests', 'avoid', 'baitWords']) {
      if (Array.isArray(r[k])) o[k] = r[k].map((w) => String(w).trim()).filter(Boolean);
    }
    if (r.channels && typeof r.channels === 'object' && !Array.isArray(r.channels)) {
      o.channels = {};
      for (const [key, v] of Object.entries(r.channels)) {
        if (!key || !v || typeof v !== 'object') continue;
        const boost = Number(v.boost);
        if (!Number.isFinite(boost)) continue;
        o.channels[key] = { name: typeof v.name === 'string' && v.name ? v.name : key, boost };
      }
    }
    if (Array.isArray(r.rules) && !(Number(stored.version) < 11 && mytubeIsLegacyDefaults(r.rules, MYTUBE_LEGACY_RECS))) {
      o.rules = r.rules
        .filter((x) => x && typeof x === 'object')
        .map((x) => ({
          enabled: x.enabled !== false,
          name: typeof x.name === 'string' ? x.name : '',
          score: Number.isFinite(Number(x.score)) ? Number(x.score) : 0,
          when: Array.isArray(x.when)
            ? x.when
                .filter((w) => w && typeof w.key === 'string')
                .map((w) => ({
                  key: w.key,
                  op: MYTUBE_RECS_OPS_ALL.includes(w.op) ? w.op : '<',
                  value: w.value === undefined || w.value === null ? '' : w.value,
                }))
            : [],
        }));
    }
  }
  if (stored.sync && typeof stored.sync === 'object') {
    const y = stored.sync;
    if (typeof y.enabled === 'boolean') out.sync.enabled = y.enabled;
    if (typeof y.gistId === 'string') out.sync.gistId = y.gistId.trim();
    if (Number(y.intervalMinutes) >= 1) out.sync.intervalMinutes = Math.round(Number(y.intervalMinutes));
    if (typeof y.includeSettings === 'boolean') out.sync.includeSettings = y.includeSettings;
  }
  if (Number(stored.savedAt) > 0) out.savedAt = Number(stored.savedAt);
  return out;
}

function mytubeLoad() {
  return new Promise((resolve) => {
    chrome.storage.local.get('settings', (d) => resolve(mytubeMerge(d && d.settings)));
  });
}

function mytubeWantsGrayscale(settings) {
  return settings?.enabled !== false && settings?.toggles?.grayscale !== false;
}

async function mytubeSave(settings) {
  // The popup and options compare save times to recognize their own writes.
  // Two changes in the same millisecond must still have distinct timestamps.
  settings.savedAt = Math.max(Date.now(), (Number.isSafeInteger(settings.savedAt) ? settings.savedAt : 0) + 1);
  const grayscale = mytubeWantsGrayscale(settings);
  await chrome.storage.local.set({ settings });
  if (globalThis.location?.protocol === 'chrome-extension:' && typeof document !== 'undefined') {
    const result = await chrome.runtime.sendMessage({ type:'mytube-sync-appearance', grayscale });
    if (!result?.ok) throw new Error(result?.error || 'Could not save the startup appearance.');
  }
}

const MYTUBE_LEGACY_VERDICT_TAGS = { great: ['quality', 'interesting'], worth: ['interesting'], waste: ['empty'], bait: ['bait'] };
function mytubeWatchTags(h) {
  if (Array.isArray(h.tags)) return h.tags;
  return Object.hasOwn(MYTUBE_LEGACY_VERDICT_TAGS, h.verdict) ? MYTUBE_LEGACY_VERDICT_TAGS[h.verdict] : [];
}

// Namespaced reasons cannot collide with user-defined tag IDs.
const MYTUBE_SKIP_FORMATS = [
  { id: 'format:reaction', label: 'Reactions' },
  { id: 'format:interview', label: 'Interviews' },
  { id: 'format:podcast', label: 'Podcasts' },
  { id: 'format:livestream', label: 'Livestreams' },
  { id: 'format:shorts', label: 'Shorts' },
  { id: 'format:excerpt', label: 'Short excerpts' },
  { id: 'format:tutorial', label: 'Tutorials' },
  { id: 'format:compilation', label: 'Compilations' },
];
const MYTUBE_SKIP_PRESENTATION = [
  { id: 'presentation:sensational-title', label: 'Sensational titles' },
  { id: 'presentation:thumbnail', label: 'Thumbnails' },
  { id: 'presentation:clickbait-thumbnail', label: 'Clickbait thumbnails' },
  { id: 'presentation:disturbing-imagery', label: 'Disturbing imagery' },
  { id: 'presentation:spoiler', label: 'Spoilers' },
];
const MYTUBE_SCOPED_REASONS = new Map([...MYTUBE_SKIP_FORMATS, ...MYTUBE_SKIP_PRESENTATION].map(r => [r.id, r.label]));

function mytubeFeedbackText(text) {
  if (typeof text !== 'string') return '';
  return text.replace(/\s+/gu, ' ').trim().slice(0, 160).replace(/[\uD800-\uDBFF]$/u, '').trimEnd();
}

function mytubeSkipNote(text) {
  const note = mytubeFeedbackText(text);
  return note && 'note:' + note;
}

function mytubeVisualRule(text) {
  const description = mytubeFeedbackText(text);
  return description && 'visual:' + description;
}

// Use the rendition displayed on this card. Cropping and alternate artwork
// can differ from the default thumbnail for the same video.
function mytubeThumbnailUrl(value, videoId) {
  if (typeof value !== 'string' || !value || value.length > 2048 || typeof videoId !== 'string' || !/^[\w-]{11}$/.test(videoId)) return '';
  let url;
  try { url = new URL(value); } catch { return ''; }
  if (url.origin !== 'https://i.ytimg.com' || url.username || url.password) return '';
  const path = url.pathname.match(/^\/vi(?:_webp)?\/([\w-]{11})\/[\w-]{1,96}\.(?:jpe?g|webp)$/i);
  if (!path || path[1] !== videoId) return '';
  url.hash = '';
  for (const key of new Set(url.searchParams.keys())) {
    if (!['sqp', 'rs', 'v'].includes(key)) url.searchParams.delete(key);
  }
  return url.href;
}

function mytubeVisualCorrection(history, id, rule) {
  const entry = Array.isArray(history) && history.find(h => h?.id === id);
  return Array.isArray(entry?.visualCorrections) ? entry.visualCorrections.find(c => c?.rule === rule) || null : null;
}

// A replay frame is identified by its actual JPEG. Only native thumbnail
// URLs may be passed to fetch or used directly as an image source.
function mytubeThumbnailKey(value, videoId) {
  const replay = typeof value === 'string' && /^mytube-frame:([\w-]{11}):[0-9a-f]{64}$/.exec(value);
  return replay && replay[1] === videoId ? value : mytubeThumbnailUrl(value, videoId);
}

// Identical instructions share one rule. Prefer a saved reference when
// available, then the most recent example. Keep the order stable across tabs.
function mytubeVisualRules(history) {
  const rules = new Map();
  for (const entry of Array.isArray(history) ? history : []) {
    if (entry?.vote !== 'meh' || !Array.isArray(entry.why) || typeof entry.id !== 'string' || !/^[\w-]{11}$/.test(entry.id)) continue;
    for (const id of entry.why) {
      if (typeof id !== 'string' || !id.startsWith('visual:')) continue;
      const text = mytubeFeedbackText(id.slice(7));
      if (!text) continue;
      const thumbnail = mytubeThumbnailKey(entry.visualThumbnail, entry.id);
      const at = Number(entry.feedbackAt || entry.at) || 0;
      const previous = rules.get(text);
      if (previous && (previous.thumbnail && !thumbnail || !!previous.thumbnail === !!thumbnail &&
        (previous.at > at || previous.at === at && previous.videoId <= entry.id))) continue;
      rules.set(text, { text, videoId: entry.id, thumbnail, at });
    }
  }
  const exceptions = new Map();
  for (const h of Array.isArray(history) ? history : []) {
    if (!Array.isArray(h?.visualCorrections) || !/^[\w-]{11}$/.test(h.id)) continue;
    for (const correction of h.visualCorrections) {
      if (correction?.mode !== 'similar' || !rules.has(correction.rule)) continue;
      const example = { videoId: h.id, thumbnail: mytubeThumbnailKey(correction.thumbnail, h.id),
        note: mytubeFeedbackText(correction.note) };
      if (/^[0-9a-f]{64}$/.test(correction.sampleKey || '')) example.sampleKey = correction.sampleKey;
      if (!exceptions.has(correction.rule)) exceptions.set(correction.rule, []);
      exceptions.get(correction.rule).push(example);
    }
  }
  return [...rules.keys()].sort().map(text => {
    const { videoId, thumbnail } = rules.get(text);
    const result = { text, videoId, thumbnail };
    if (exceptions.has(text)) result.exceptions = exceptions.get(text).sort((a,b) => a.videoId.localeCompare(b.videoId, 'en'));
    return result;
  });
}

function mytubeNormalizedTitle(text) {
  return text.normalize('NFC').toLowerCase().replace(/\s+/gu, ' ').trim();
}

function mytubeHiddenTitle(text) {
  if (typeof text !== 'string') return '';
  const phrase = mytubeNormalizedTitle(text).slice(0, 80).replace(/[\uD800-\uDBFF]$/u, '').trimEnd();
  return phrase ? 'hide-title:' + phrase : '';
}

function mytubeTitleMatcher(phrase) {
  // Escape metacharacters so “C++” stays literal. Unicode boundaries also
  // distinguish a whole Russian word from the middle of a longer word.
  const literal = phrase.replace(/[{}.*+?^$()|[\]\\]/g, '\\$&');
  return new RegExp('(?<![\\p{L}\\p{M}\\p{N}_])' + literal + '(?![\\p{L}\\p{M}\\p{N}_])', 'u');
}

// Match explicit format cues. The viewer can also identify a format that the
// title never mentions. That decision will carry over to identifiable cards.
const MYTUBE_FORMAT_CUES = [
  ['format:reaction', /\b(?:reacts|we react) to\b|^(?:(?:my|first(?: time)?) )?reaction(?:$|:| to\b| video\b)|\b(?:trailer|music video) reaction\b|^реакция(?:$|:| на\s)/iu],
  ['format:interview', /^(?:interview|интервью)(?:$|:)|\binterview with\b|(?:^|[^\p{L}])интервью с\s/iu],
  ['format:podcast', /^(?:podcast|подкаст)(?:$|:)|(?:^|[^\p{L}])(?:podcast|подкаст)\s*(?:#|ep\.?\s*\d|episode\s*\d|выпуск\s*\d|№)/iu],
  ['format:livestream', /^(?:livestream|live stream|прямой эфир|стрим)(?:$|:|\s*[#№]|\s+(?:of|from|из)\s)/iu],
  ['format:tutorial', /\btutorial(?:$|:| for\b)|^(?:how to|как (?:сделать|настроить|собрать))\s|^туториал(?:$|:| по\s)/iu],
  ['format:compilation', /^compilation(?:$|:| of\b)|^(?:сборник|подборка)(?:$|:|\s)|\b(?:fail|clip|meme|highlight)s? compilation\b/iu],
];

// A clip is an excerpt of a longer work. The Shorts badge and a short runtime
// also describe complete videos, so neither identifies an excerpt on its own.
function mytubeShortFormat(card) {
  if (!(card.duration > 0 && card.duration <= 120) || card.live || card.upcoming) return '';
  const title = String(card.title || '').toLowerCase();
  if (/\b(?:memes?|parody|tutorial|guide|breakdown|analysis|explained|review|how to)\b|(?:^|[^\p{L}])(?:мем(?:ы|чик)?|пароди[яию]|гайд|разбор|туториал|обзор|как (?:сделать|настроить|собрать))(?:$|[^\p{L}])/u.test(title)) return '';
  const gameplay = /\b(?:gameplay\s+(?:clip|moment|highlight)s?|gam(?:e|ing)\s+clips?|gameplayclip|gamingclips?)\b|(?:отрывок геймплея|игровой момент)/u.test(title);
  const game = /\b(?:valorant|counter[- ]strike|cs:go|cs2|fortnite|overwatch|apex legends|warzone|dota\s?2|minecraft|gameplay)\b|(?:майнкрафт|геймплей|валорант)/u.test(title);
  const moment = /\b(?:clips?|clutch|headshot|[1-5]\s*v(?:s\.?)?\s*[1-5]|ace|quadra\s?kill|penta\s?kill)\b|(?:клатч|хедшот|пентакилл)/u.test(title);
  if (gameplay || (game && moment)) return 'gameplay';
  const excerpt = /\b(?:(?:movie|episode|tv|podcast|interview|stream|match|official) clips?|(?:deleted|post[- ]credits) scene|excerpt from|scene from|match highlights?)\b|#(?:clips?|movieclip|podcastclips)\b/u;
  const fragment = /(?<!\p{L})(?:отрывок из|сцена из|(?:отрывок|фрагмент) (?:фильма|сериала|мультфильма|матча|выступления|интервью|подкаста|стрима))(?!\p{L})/u;
  const sections = title.split(/[|()[\]]|\s[-–—]\s/u);
  const labeled = sections.some(section => /^(?:clips?|excerpt|отрывок|фрагмент)(?:$| [#№]\d+$| from\s)/u.test(section.trim()));
  if (excerpt.test(title) || fragment.test(title) || labeled) return 'excerpt';
  if (/#(?:edit|amv|fancam)\b|\b(?:fan[ -]?edit|fancam|amv|velocity edit)\b|(?:^|[^\p{L}])эдит(?:$|[^\p{L}])/u.test(title)) return 'edit';
  return '';
}

function mytubeDetectedSkipReasons(card, baitWords = []) {
  const title = String(card.title || '').trim();
  const sections = title.split(/[|()[\]]|\s+[-–—]\s+/u).map(section => section.trim());
  const reasons = MYTUBE_FORMAT_CUES.filter(([, cue]) => sections.some(s => cue.test(s))).map(([id]) => id);
  if (card.short) reasons.push('format:shorts');
  const fragment = mytubeShortFormat(card);
  if (fragment === 'excerpt' || fragment === 'gameplay') reasons.push('format:excerpt');
  if (card.live && !reasons.includes('format:livestream')) reasons.push('format:livestream');
  const lower = title.toLowerCase();
  if ((card.capsRatio >= 0.65 && title.length >= 15) || card.exclam >= 2 ||
      baitWords.some(word => word && lower.includes(String(word).toLowerCase()))) reasons.push('presentation:sensational-title');
  const withSpoilers = lower.replace(/\b(?:no|without) spoilers?\b|\bspoiler[ -]?free\b|без спойлеров/gu, '');
  if (/\bspoilers?\b|(?:^|[^\p{L}])спойлер(?:ы|ов|ами)?(?:$|[^\p{L}])/u.test(withSpoilers)) reasons.push('presentation:spoiler');
  return reasons;
}

// Read old skip/reason pairs without rewriting the user's history.
function mytubeFixedSkipReason(id) {
  return id === 'seen' || id === 'notnow' || id === 'repeat';
}

function mytubeCardDecision(h, now = Date.now()) {
  let vote = h.vote || '';
  let why = Array.isArray(h.why) ? h.why.filter(id => typeof id === 'string') : [];
  let until = 0;
  if (vote === 'bait') {
    vote = 'meh';
    if (!why.includes('bait')) why = [...why, 'bait'];
  }
  if (vote === 'meh') {
    const reasons = why.filter(id => !mytubeFixedSkipReason(id));
    if (reasons.length) why = reasons;
    else if (why.includes('seen')) vote = 'seen';
    else if (why.includes('repeat')) vote = 'repeat';
    else if (why.includes('notnow')) vote = 'later';
    else vote = 'hide';
  }
  if (vote === 'later' || vote === 'repeat') {
    const start = Number(h.feedbackAt) || Number(h.at);
    until = Number.isFinite(h.snoozeUntil) && h.snoozeUntil > 0 ? h.snoozeUntil : start + (vote === 'repeat' ? 7 : 1) * 86400000;
    if (!(until > now)) { vote = ''; until = 0; }
  }
  if (vote !== 'want' && vote !== 'meh') why = [];
  return { vote, why, until, hide: ['seen', 'later', 'repeat', 'hide', 'meh'].includes(vote) };
}

function mytubeHiddenFormats(why) {
  const ids = new Set(why);
  return MYTUBE_SKIP_FORMATS.filter(f => ids.has(f.id) && ids.has('strict:' + f.id)).map(f => f.id);
}

function mytubeRecentPreferences(history, recs, now = new Date(), videoId = '', similarSkipId = '') {
  const clean = (s, limit) => typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, limit) : '';
  const cutoff = now.getTime() - 30 * 86400000;
  const recent = (Array.isArray(history) ? history : [])
    .filter(h => h && h.id !== videoId && h.at >= cutoff && h.at <= now.getTime())
    .sort((a, b) => b.at - a.at);
  const watched = recent.filter(h => Number.isFinite(h.watched) && h.watched >= 60);
  const minutes = watched.slice(0, 15).map(h => Math.max(1, Math.round(Math.min(h.watched, h.duration > 0 ? h.duration : h.watched) / 60)))
    .sort((a, b) => a - b);
  const middle = Math.floor(minutes.length / 2);
  const typicalMinutes = minutes.length < 3 ? null : Math.round((minutes[middle] + minutes[(minutes.length - 1) >> 1]) / 2);
  const likedExamples = [], dislikedExamples = [], skippedExamples = [], finished = [], skipPreferences = [];
  let matchedExample;
  const preferencesSeen = new Set();
  for (const h of recent) {
    if (!h.title) continue;
    const decision = mytubeCardDecision(h, now.getTime());
    const watchTags = mytubeWatchTags(h);
    const rated = (recs.tags || []).filter(t => watchTags.includes(t.id));
    const reasons = (recs.cardTags || []).filter(t => decision.why.includes(t.id));
    const scoped = decision.why.filter(id => MYTUBE_SCOPED_REASONS.has(id));
    const rawNote = decision.why.find(id => id.startsWith('note:'));
    const note = rawNote ? mytubeSkipNote(rawNote.slice(5)).slice(5) : '';
    if (decision.vote === 'meh' && (scoped.length || note) && skipPreferences.length < 6 &&
        (h.feedbackAt || h.at) >= cutoff) {
      const labels = [...new Set([...scoped.map(id => MYTUBE_SCOPED_REASONS.get(id)),
        ...reasons.map(t => clean(t.label, 60))])].slice(0, 10);
      const entry = note ? { reasons: labels, note } : { reasons: labels };
      const key = JSON.stringify(entry);
      if (!preferencesSeen.has(key)) { skipPreferences.push(entry); preferencesSeen.add(key); }
    }
    const weight = rated.reduce((n, t) => n + (Number(t.weight) || 0), 0);
    const tags = (weight ? rated : reasons).slice(0, 3).map(t => clean(t.label, 60));
    const recentVote = (h.feedbackAt || h.at) >= cutoff;
    const fewer = recentVote && decision.vote === 'meh' && decision.why.includes(MYTUBE_LESS_SIMILAR);
    const skipped = recentVote && decision.vote === 'hide';
    if (!weight && fewer) tags.unshift('Asked for fewer similar videos');
    if (!weight && decision.vote === 'want') tags.unshift('Marked want to watch');
    if (!weight && decision.vote === 'love') tags.unshift('Requested more from this channel');
    if (!weight && skipped) tags.unshift('Skipped in the feed');
    const example = { title: clean(h.title, 120), tags: tags.slice(0, 3) };
    const topicDislike = decision.vote === 'meh' && reasons.some(t => t.words && t.weight < 0);
    const sign = weight || (['want', 'love'].includes(decision.vote) ? 1 : topicDislike || fewer ? -1 : 0);
    if (h.id === similarSkipId && (sign < 0 || (!sign && skipped))) matchedExample = example;
    else if (sign > 0 && likedExamples.length < 3) likedExamples.push(example);
    else if (sign < 0 && dislikedExamples.length < 3) dislikedExamples.push(example);
    else if (!sign && skipped && skippedExamples.length < 3) skippedExamples.push(example);
    else if (!sign && !decision.hide && !rated.length && !scoped.length && !note && !reasons.some(t => t.weight < 0) && h.duration >= 60 && h.watched / h.duration >= 0.8 && finished.length < 3)
      finished.push({ ...example, tags: ['Watched at least 80%'] });
    if (likedExamples.length === 3 && dislikedExamples.length === 3 && skipPreferences.length === 6 && (!similarSkipId || matchedExample)) break;
  }
  const negative = matchedExample ? [matchedExample, ...dislikedExamples, ...skippedExamples] : dislikedExamples.concat(skippedExamples);
  return { likedExamples: likedExamples.concat(finished).slice(0, 3), dislikedExamples: negative.slice(0, 3),
    skipPreferences, typicalMinutes, recentWatchCount: watched.length };
}
