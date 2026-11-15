// Shared settings helpers: defaults, merge, load, save.
// Used by content.js, options, popup and background (via importScripts).

const MYTUBE_SETTINGS_VERSION = 13;
const MYTUBE_OPS = ['<', '<=', '>', '>=', '=', '!='];

function mytubeId() {
  return 'c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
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
      hideBelow: -50,
      dimBelow: -15,
      sort: false,
      showScore: false,
      pages: { home: true, subs: true, search: true, related: true, channel: false, other: false },
      // Discovery: on these pages a card needs a positive score to be shown at all.
      onlyPositive: { home: true, subs: false, search: false, related: true, channel: false, other: false },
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
    for (const k of ['hideBelow', 'dimBelow']) if (Number.isFinite(Number(r[k])) && r[k] !== '' && r[k] !== null) o[k] = Number(r[k]);
    if (r.pages && typeof r.pages === 'object') {
      for (const k of Object.keys(o.pages)) if (typeof r.pages[k] === 'boolean') o.pages[k] = r.pages[k];
    }
    if (r.learn && typeof r.learn === 'object' && typeof r.learn.enabled === 'boolean') o.learn.enabled = r.learn.enabled;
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

function mytubeSave(settings) {
  settings.savedAt = Date.now();   // sync: the newer settings win
  return chrome.storage.local.set({ settings });
}
