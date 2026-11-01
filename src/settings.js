// Общие функции настроек: значения по умолчанию, слияние, загрузка, сохранение.
// Используется в content.js, options, popup и background (через importScripts).

const MYTUBE_SETTINGS_VERSION = 3;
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
    enabled: true,
    toggles,
    custom: [],
    quality: {
      enabled: true,
      fallback: 'hd1080',
      reapplyOnResize: true,
      respectManual: true,
      rules: [
        { enabled: true, name: 'Экономия трафика в браузере', quality: 'medium',
          when: [{ key: 'saveData', op: '=', value: 'true' }] },
        { enabled: true, name: 'Сеть 2g/3g по оценке браузера', quality: 'hd720',
          when: [{ key: 'effectiveType', op: '!=', value: '4g' }] },
        { enabled: true, name: 'Полный экран — под разрешение экрана', quality: 'fit',
          when: [{ key: 'fullscreen', op: '=', value: 'true' }] },
        { enabled: true, name: 'Маленький плеер (< 450 px)', quality: 'hd720',
          when: [{ key: 'playerHeight', op: '<', value: 450 }] },
        { enabled: false, name: 'Пример: по замеренной скорости (нужен замер)', quality: 'hd720',
          when: [{ key: 'speedMbps', op: '<', value: 8 }] },
        { enabled: false, name: 'Пример: downlink < 1.5 (ненадёжно, см. подсказку)', quality: 'medium',
          when: [{ key: 'downlink', op: '<', value: 1.5 }] },
      ],
      probe: {
        enabled: false,
        url: 'https://speed.cloudflare.com/__down?bytes=3000000',
        ttlMinutes: 10,
      },
    },
    sponsorblock: {
      enabled: true,
      server: 'https://sponsor.ajay.app',
      showMarkers: true,
      toast: true,
      // Действие по категории: skip — пропускать, mute — глушить звук, mark — только метка на полосе, off — не запрашивать.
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
      learn: { enabled: true },
      channels: {},
      rules: [
        { enabled: true, name: 'Уже просмотрено (≥ 90 %)', score: -100,
          when: [{ key: 'watchedPct', op: '>=', value: 90 }] },
        { enabled: true, name: 'Любимый канал (по истории)', score: 25,
          when: [{ key: 'channelAffinity', op: '>=', value: 60 }] },
        { enabled: true, name: 'Канал, который обычно не досматриваю', score: -25,
          when: [{ key: 'channelWatched', op: '>=', value: 3 }, { key: 'channelCompletion', op: '<', value: 25 }] },
        { enabled: true, name: 'Похоже на то, что я смотрю (слова заголовка)', score: 10,
          when: [{ key: 'keywordHits', op: '>=', value: 2 }] },
        { enabled: true, name: 'Кликбейт: заголовок капсом', score: -20,
          when: [{ key: 'capsRatio', op: '>=', value: 0.6 }, { key: 'titleLen', op: '>=', value: 15 }] },
        { enabled: true, name: 'Кликбейт: много «!»', score: -10,
          when: [{ key: 'exclam', op: '>=', value: 2 }] },
        { enabled: false, name: 'Пример: недосмотренное — выше', score: 15,
          when: [{ key: 'watchedPct', op: '>=', value: 5 }, { key: 'watchedPct', op: '<', value: 90 }] },
        { enabled: false, name: 'Пример: короче 2 минут', score: -20,
          when: [{ key: 'durationMin', op: '<', value: 2 }] },
        { enabled: false, name: 'Пример: длиннее 3 часов', score: -20,
          when: [{ key: 'durationMin', op: '>', value: 180 }] },
        { enabled: false, name: 'Пример: на главной старше года', score: -10,
          when: [{ key: 'page', op: '=', value: 'home' }, { key: 'ageDays', op: '>', value: 365 }] },
        { enabled: false, name: 'Пример: меньше 1000 просмотров', score: -5,
          when: [{ key: 'views', op: '<', value: 1000 }] },
        { enabled: false, name: 'Пример: слово в заголовке', score: -100,
          when: [{ key: 'title', op: 'contains', value: 'реакция' }] },
      ],
    },
  };
}

const MYTUBE_RECS_OPS_ALL = MYTUBE_OPS.concat(['contains', '!contains', '~']);

// Накладывает сохранённые/импортированные настройки на значения по умолчанию.
// Неизвестное отбрасывается, новые переключатели получают свои def.
function mytubeMerge(stored) {
  const out = mytubeDefaults();
  if (!stored || typeof stored !== 'object') return out;

  if (typeof stored.enabled === 'boolean') out.enabled = stored.enabled;

  if (stored.toggles && typeof stored.toggles === 'object') {
    for (const id of Object.keys(out.toggles)) {
      if (typeof stored.toggles[id] === 'boolean') out.toggles[id] = stored.toggles[id];
    }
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
    // Миграция с версии < 3: старый стандартный набор опирался на ненадёжный downlink
    // и занижал качество. Если правила не трогали руками — заменяем на новые стандартные.
    const legacyNames = ['Экономия трафика в браузере', 'Медленная сеть (< 1.5 Мбит/с)', 'Средняя сеть (< 4 Мбит/с)',
      'Полный экран — под разрешение экрана', 'Маленький плеер (< 450 px)', 'Пример: по замеренной скорости (нужен замер)'];
    const untouched = Array.isArray(q.rules) && q.rules.length === legacyNames.length &&
      q.rules.every((r, i) => r && r.name === legacyNames[i]);
    if (Array.isArray(q.rules) && !(Number(stored.version) < 3 && untouched)) {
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
    if (r.channels && typeof r.channels === 'object' && !Array.isArray(r.channels)) {
      o.channels = {};
      for (const [key, v] of Object.entries(r.channels)) {
        if (!key || !v || typeof v !== 'object') continue;
        const boost = Number(v.boost);
        if (!Number.isFinite(boost)) continue;
        o.channels[key] = { name: typeof v.name === 'string' && v.name ? v.name : key, boost };
      }
    }
    if (Array.isArray(r.rules)) {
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
  return out;
}

function mytubeLoad() {
  return new Promise((resolve) => {
    chrome.storage.local.get('settings', (d) => resolve(mytubeMerge(d && d.settings)));
  });
}

function mytubeSave(settings) {
  return chrome.storage.local.set({ settings });
}
