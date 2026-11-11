// Recommendations. Every video card gets a score: channel boost plus every matching rule
// (settings.recs.rules, additive). Below the thresholds a card is dimmed or hidden;
// feeds can optionally be sorted by score.
//
// The profile is built locally from watch history: player.js reports seconds actually
// watched, content.js forwards them here, and channel affinity/completion and title
// keywords are derived. Everything stays in chrome.storage.local.
//
// Loaded both as a content script and on the options page, so nothing runs at top level.

const MYTUBE_RECS_STR_OPS = ['contains', '!contains', '~'];

// Condition keys: k — name, t — type (number | bool | string | enum), l — label.
const MYTUBE_RECS_KEYS = [
  { k: 'page', t: 'enum', l: 'Page', values: ['home', 'subs', 'search', 'related', 'channel', 'other'] },
  { k: 'title', t: 'string', l: 'Video title' },
  { k: 'channel', t: 'string', l: 'Channel name' },
  { k: 'durationMin', t: 'number', l: 'Duration, minutes (none for live)' },
  { k: 'views', t: 'number', l: 'Views' },
  { k: 'ageDays', t: 'number', l: 'Video age, days' },
  { k: 'watchedPct', t: 'number', l: 'Watched, % (thumbnail progress bar)' },
  { k: 'live', t: 'bool', l: 'Live stream' },
  { k: 'upcoming', t: 'bool', l: 'Premiere / scheduled' },
  { k: 'short', t: 'bool', l: 'Shorts' },
  { k: 'titleLen', t: 'number', l: 'Title length, characters' },
  { k: 'capsRatio', t: 'number', l: 'Uppercase share in the title, 0–1' },
  { k: 'exclam', t: 'number', l: 'Number of "!" in the title' },
  { k: 'emoji', t: 'number', l: 'Number of emoji in the title' },
  { k: 'channelAffinity', t: 'number', l: 'Channel affinity, 0–100 (from history)' },
  { k: 'channelWatched', t: 'number', l: 'Channel videos opened (from history)' },
  { k: 'channelCompletion', t: 'number', l: 'Channel completion, % (from history)' },
  { k: 'keywordHits', t: 'number', l: 'Matches with my watched-title keywords' },
  { k: 'regretHits', t: 'number', l: 'Matches with titles of videos I bailed on' },
  { k: 'interestHits', t: 'number', l: 'Matches with my interests list' },
  { k: 'avoidHits', t: 'number', l: 'Matches with my avoid list' },
  { k: 'baitHits', t: 'number', l: 'Matches with the bait words list' },
  { k: 'viewsPerDay', t: 'number', l: 'Views per day since upload' },
  { k: 'vote', t: 'enum', l: 'My vote on this video (card bar)', values: ['none', 'want', 'love', 'meh', 'channel'] },
  { k: 'voteScore', t: 'number', l: 'Vote plus reason weights on this video (card bar)' },
  { k: 'voteWhy', t: 'string', l: 'Reason ids picked on the card bar (space separated)' },
  { k: 'tagScore', t: 'number', l: 'Sum of my tag weights on this video (watch page)' },
  { k: 'channelTagAvg', t: 'number', l: 'Average tag score of the channel, −3…3' },
  { k: 'channelTagged', t: 'number', l: 'How many videos of the channel I tagged' },
];

const MYTUBE_RECS = (() => {
  const STYLE_ID = 'mytube-recs-style';
  const CARD_SEL = 'ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer, ytd-compact-video-renderer, yt-lockup-view-model';
  const SKIP_PATH = /^\/(feed\/(history|library|playlists|you|downloads)|playlist)/;
  const HISTORY_MAX = 3000;
  const HALF_LIFE_DAYS = 90;      // history entry weight halves every 90 days
  const TERM_MIN_WEIGHT = 1.5;    // a term enters the profile after ~2 weighted occurrences
  const MULT = { 'тыс': 1e3, 'k': 1e3, 'млн': 1e6, 'm': 1e6, 'млрд': 1e9, 'b': 1e9 };
  const STOP = new Set(('это этот этой этого какой какая какое когда почему зачем самый самая самое очень просто будет быть есть ' +
    'также только можно нужно видео часть новый новая новое лучший лучшие лучшая против после перед между через ' +
    'всех всем всего ваша ваше ваши наши наше наша тебе себя себе меня него неё них этом этих ' +
    'this that with from your have what when which there their they will just into than then more most ' +
    'about every video part best full over under some other such only also like make made does ' +
    'how why who where here were been being because should could would').split(' '));

  const CSS = `
[data-mytube-rec="hide"]{display:none!important}
[data-mytube-rec="dim"]{opacity:.35!important;filter:grayscale(.8)}
[data-mytube-rec="dim"]:hover{opacity:1!important;filter:none}
[data-mytube-explore] a#thumbnail{outline:2px dashed rgba(62,166,255,.55);outline-offset:-2px;border-radius:12px}
[data-mytube-score]{position:relative}
.mytube-score{position:absolute;top:6px;left:6px;z-index:10;background:rgba(30,30,30,.85);color:#fff;font:600 11px/1 system-ui,Segoe UI,sans-serif;padding:4px 6px;border-radius:4px;cursor:help;white-space:pre}
.mytube-score.neg{background:rgba(170,40,40,.9)}
.mytube-score.pos{background:rgba(40,130,70,.9)}
.mytube-bar{display:flex;gap:4px;margin:4px 0 2px;font:11px/1 system-ui,Segoe UI,sans-serif;container-type:inline-size}
.mytube-bar button{flex:1;display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:0;background:rgba(255,255,255,.06);color:#aaa;border:1px solid rgba(255,255,255,.12);border-radius:6px;padding:4px 2px;cursor:pointer;font:inherit;white-space:nowrap}
.mytube-bar button:hover{background:rgba(255,255,255,.14);color:#fff}
.mytube-bar button.on{color:#fff;border-color:transparent}
.mytube-bar button.on[data-vote="want"]{background:#2d8a4e}
.mytube-bar button.on[data-vote="love"]{background:#1f6f8a}
.mytube-bar button.on[data-vote="meh"]{background:#6b5a3a}
.mytube-bar button.on[data-vote="bait"]{background:#a53030}
.mytube-bar button.on[data-vote="channel"]{background:#5a1f1f}
.mytube-bar .sep{width:1px;background:rgba(255,255,255,.15);margin:2px 1px}
@container (max-width:300px){.mytube-bar .t{display:none}.mytube-bar button{padding:4px 0}}
.mytube-why{display:flex;flex-wrap:wrap;align-items:center;gap:3px;margin:0 0 4px;font:11px/1 system-ui,Segoe UI,sans-serif}
.mytube-why .lbl{color:#777;margin-right:3px}
.mytube-why button{background:rgba(255,255,255,.05);color:#999;border:1px solid rgba(255,255,255,.1);border-radius:10px;padding:3px 8px;cursor:pointer;font:inherit;white-space:nowrap}
.mytube-why button:hover{background:rgba(255,255,255,.14);color:#fff}
.mytube-why button.on{color:#fff;border-color:transparent}
.mytube-why button.on[data-sign="pos"]{background:#2d8a4e}
.mytube-why button.on[data-sign="neg"]{background:#a53030}
.mytube-why button.on[data-sign="zero"]{background:#555}
html:not([dark]) .mytube-why button{background:rgba(0,0,0,.04);color:#555;border-color:rgba(0,0,0,.1)}
html:not([dark]) .mytube-why button:hover{background:rgba(0,0,0,.12);color:#000}
html[dark] .mytube-bar button,.mytube-bar button{color:#aaa}
html:not([dark]) .mytube-bar button{background:rgba(0,0,0,.05);color:#555;border-color:rgba(0,0,0,.12)}
html:not([dark]) .mytube-bar button:hover{background:rgba(0,0,0,.12);color:#000}
#mytube-tags{display:flex;align-items:center;gap:6px;margin:10px 0 2px;padding:6px 10px;border:1px solid rgba(255,255,255,.12);border-radius:10px;font:12px system-ui,Segoe UI,sans-serif;color:#aaa;transition:border-color .3s,box-shadow .3s}
#mytube-tags .lbl{margin-right:4px;font-weight:600}
#mytube-tags button{background:rgba(255,255,255,.06);color:#ccc;border:1px solid rgba(255,255,255,.12);border-radius:16px;padding:5px 11px;cursor:pointer;font:inherit}
#mytube-tags button:hover{background:rgba(255,255,255,.14);color:#fff}
#mytube-tags button.on{color:#fff;border-color:transparent}
#mytube-tags{flex-wrap:wrap}
#mytube-tags button.on[data-sign="pos"]{background:#2d8a4e}
#mytube-tags button.on[data-sign="neg"]{background:#a53030}
#mytube-tags button.on[data-sign="zero"]{background:#555}
#mytube-tags button::before{content:"";display:inline-block;width:6px;height:6px;border-radius:50%;margin-right:6px;vertical-align:1px;background:#666}
#mytube-tags button[data-sign="pos"]::before{background:#2d8a4e}
#mytube-tags button[data-sign="neg"]::before{background:#a53030}
#mytube-tags button.on::before{background:rgba(255,255,255,.7)}
#mytube-tags .sep{width:1px;height:18px;background:rgba(255,255,255,.18);margin:0 4px}
#mytube-tags .grp{font-size:11px;color:#777;margin-right:2px}
html:not([dark]) #mytube-tags .sep{background:rgba(0,0,0,.18)}
#mytube-tags.ask{border-color:#f0b53c;box-shadow:0 0 0 3px rgba(240,181,60,.18);color:#f0b53c}
html:not([dark]) #mytube-tags{border-color:rgba(0,0,0,.12);color:#555}
html:not([dark]) #mytube-tags button{background:rgba(0,0,0,.05);color:#333;border-color:rgba(0,0,0,.12)}
#mytube-chip{position:fixed;left:16px;bottom:16px;z-index:2147483000;background:rgba(20,20,20,.92);color:#ddd;border:1px solid #444;border-radius:16px;padding:6px 12px;font:12px system-ui,Segoe UI,sans-serif;cursor:pointer}
#mytube-chip:hover{background:#333}
#mytube-chip.on{border-color:#f0b53c;color:#f0b53c}
`;

  let S = null;              // settings.recs
  let history = [];
  let profile = { channels: {}, byName: {}, terms: {}, count: 0 };
  let chIndex = { byKey: {}, byName: {} };
  let observer = null;
  let timer = 0;
  let saveTimer = 0;
  let profileTimer = 0;
  let gen = 0;
  const cache = new WeakMap();
  const reCache = new Map();
  let stats = { scored: 0, hidden: 0, dimmed: 0 };
  let historyLoaded = false;

  // ---------- helpers ----------
  function channelKeyFromHref(href) {
    if (!href) return '';
    let m = href.match(/\/(@[^/?#]+)/);
    if (m) {
      try { return decodeURIComponent(m[1]).toLowerCase(); } catch (e) { return m[1].toLowerCase(); }
    }
    m = href.match(/\/channel\/(UC[\w-]+)/);
    if (m) return m[1];
    return '';
  }

  function nameKey(name) {
    return name ? 'name:' + name.trim().toLowerCase() : '';
  }

  // Normalises user input: @handle, UC… id, channel URL or plain name.
  function normalizeChannelInput(text) {
    const t = String(text || '').trim();
    if (!t) return null;
    if (t.startsWith('@')) return { key: t.toLowerCase(), name: t };
    if (/^UC[\w-]{20,}$/.test(t)) return { key: t, name: t };
    const fromHref = t.includes('/') ? channelKeyFromHref(t) : '';
    if (fromHref) return { key: fromHref, name: fromHref };
    return { key: nameKey(t), name: t };
  }

  function parseNumber(str, mult) {
    let s = String(str).replace(/[\s  ]/g, '');
    if (!mult && /^\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, '');
    else if (!mult && /^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    else s = s.replace(',', '.');
    let v = parseFloat(s);
    if (Number.isNaN(v)) return null;
    if (mult) v *= MULT[mult.toLowerCase()] || 1;
    return Math.round(v);
  }

  function parseViews(text) {
    let m = text.match(/(\d[\d\s.,  ]*)\s*(тыс|млн|млрд|k|m|b)?\.?\s*(просмотр|views?|зрител|watching)/i);
    if (m) return parseNumber(m[1], m[2]);
    // Compact layout: "232K" / "1,2 тыс." without the word "views"; an age like "16h ago" does not match.
    m = text.match(/(?:^|[\s▷•·|])(\d{1,3}(?:[.,]\d{1,3})?)\s*(K|M|B|тыс|млн|млрд)\.?(?=$|[\s•·|])/);
    return m ? parseNumber(m[1], m[2]) : null;
  }

  function parseAgeDays(text) {
    let m = text.match(/(\d+)\s*(секунд|сек|минут|мин|час|дн|ден|недел|нед|месяц|мес|год|лет|second|sec|minute|min|hour|day|week|month|year|yr)/i);
    if (!m) {
      // Compact layout: "16h ago", "6y ago", "5mo ago", "3 д назад", "2 г. назад"
      m = text.match(/(\d+)\s*(mo|y|w|d|h|m|s|г|л|мес|нед|д|ч|мин|сек)\.?\s*(?:ago|назад)/i);
      if (!m) return null;
      const n = Number(m[1]);
      const u = m[2].toLowerCase();
      if (u === 'mo' || u === 'мес') return n * 30;
      if (u === 'y' || u === 'г' || u === 'л') return n * 365;
      if (u === 'w' || u === 'нед') return n * 7;
      if (u === 'd' || u === 'д') return n;
      if (u === 'h' || u === 'ч') return Math.round((n / 24) * 100) / 100;
      return 0;
    }
    const n = Number(m[1]);
    const u = m[2].toLowerCase();
    if (/^(сек|second|sec|мин|minute|min)/.test(u)) return 0;
    if (/^(час|hour)/.test(u)) return Math.round((n / 24) * 100) / 100;
    if (/^(дн|ден|day)/.test(u)) return n;
    if (/^(нед|week)/.test(u)) return n * 7;
    if (/^(мес|month)/.test(u)) return n * 30;
    return n * 365;
  }

  function tokens(title) {
    const out = new Set();
    for (const w of String(title || '').toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
      if (w.length < 4 || /^\d+$/.test(w) || STOP.has(w)) continue;
      out.add(w.length > 6 ? w.slice(0, 6) : w);
    }
    return out;
  }

  function regex(pattern) {
    let re = reCache.get(pattern);
    if (!re) {
      try { re = new RegExp(pattern, 'i'); } catch (e) { re = /$^/; }
      reCache.set(pattern, re);
    }
    return re;
  }

  function cmp(actual, op, raw) {
    if (actual === null || actual === undefined) return false;
    if (typeof actual === 'string') {
      const a = actual.toLowerCase();
      const v = String(raw === undefined || raw === null ? '' : raw).toLowerCase();
      switch (op) {
        case 'contains': return v !== '' && a.includes(v);
        case '!contains': return !a.includes(v);
        case '~': return v !== '' && regex(String(raw)).test(actual);
        case '=': return a === v;
        case '!=': return a !== v;
        default: return false;
      }
    }
    let v = raw;
    if (typeof actual === 'boolean') {
      v = raw === true || raw === 1 || String(raw).trim().toLowerCase() === 'true' || String(raw) === '1';
    } else {
      v = Number(raw);
      if (Number.isNaN(v)) return false;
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

  // ---------- profile from history ----------
  const VERDICT_TAGS = { great: ['quality', 'interesting'], worth: ['interesting'], waste: ['empty'], bait: ['bait'] };
  function tagsOf(h) {
    if (Array.isArray(h.tags)) return h.tags;
    if (h.verdict && VERDICT_TAGS[h.verdict]) return VERDICT_TAGS[h.verdict];
    return [];
  }

  function buildProfile(hist, tagDefs, cardDefs) {
    const defs = tagDefs || (S && S.tags) || (typeof MYTUBE_DEFAULT_TAGS !== 'undefined' ? MYTUBE_DEFAULT_TAGS : []);
    const cdefs = cardDefs || (S && S.cardTags) || (typeof MYTUBE_DEFAULT_CARD_TAGS !== 'undefined' ? MYTUBE_DEFAULT_CARD_TAGS : []);
    const now = Date.now();
    const channels = {};
    const byName = {};
    const terms = {};
    const regretRaw = {};
    const examples = {};
    const votes = {};
    const whys = {};
    const voteScores = {};
    const tagScores = {};
    const tagsById = {};
    for (const h of hist) {
      if (!h || !h.id) continue;
      const ageDays = Math.max(0, (now - (h.at || now)) / 86400000);
      const w = Math.pow(0.5, ageDays / HALF_LIFE_DAYS);
      let comp = h.duration > 0 ? Math.min(1, h.watched / h.duration) : (h.watched >= 600 ? 1 : 0.5);
      // Explicit votes from the card bar override watch behaviour: want = finished, skip = bailed.
      // The old "bait" vote is a skip with the bait reason. Reasons add their weight to voteScore;
      // reasons flagged "words" also decide how strongly the title words are learned.
      let vote = h.vote || '';
      let why = Array.isArray(h.why) ? h.why : [];
      if (vote === 'bait') { vote = 'meh'; if (!why.includes('bait')) why = [...why, 'bait']; }
      let voteScore = vote === 'want' || vote === 'love' ? 2 : vote === 'meh' ? -1 : 0;
      let whyWordsPos = 0, whyWordsNeg = 0;
      for (const wid of why) {
        const d = cdefs.find((x) => x.id === wid);
        if (!d) continue;
        const wt = Number(d.weight) || 0;
        voteScore += wt;
        if (d.words && wt > 0) whyWordsPos += wt;
        if (d.words && wt < 0) whyWordsNeg -= wt;
      }
      if (vote) { votes[h.id] = vote; whys[h.id] = why; voteScores[h.id] = voteScore; comp = vote === 'want' || vote === 'love' ? 1 : 0; }
      // A post-watch verdict from the watch page outranks both behaviour and the card vote.
      // Tags from the watch page outrank behaviour and the card vote. Old verdicts map onto tags.
      const tg = tagsOf(h);
      let tagScore = 0, wordsPos = false, wordsNeg = false;
      for (const tid of tg) {
        const d = defs.find((x) => x.id === tid);
        if (!d) continue;
        tagScore += Number(d.weight) || 0;
        if (d.words && d.weight > 0) wordsPos = true;
        if (d.words && d.weight < 0) wordsNeg = true;
      }
      if (tg.length) { tagsById[h.id] = tg; tagScores[h.id] = tagScore; if (tagScore > 0) comp = 1; else if (tagScore < 0) comp = 0; }
      const key = h.key || nameKey(h.author);
      if (key && vote !== 'channel') {
        const c = channels[key] || (channels[key] = { key, name: h.author || key, n: 0, w: 0, compW: 0, last: 0, tagW: 0, tagWsum: 0, tagN: 0 });
        c.n++;
        c.w += w;
        c.compW += comp * w;
        if (tg.length) { c.tagW += tagScore * w; c.tagWsum += w; c.tagN++; }
        if (h.at > c.last) c.last = h.at;
        if (h.author) { c.name = h.author; byName[h.author.toLowerCase()] = key; }
      }
      const example = (t) => { if (!examples[t]) examples[t] = String(h.title).toLowerCase().split(/[^\p{L}\p{N}]+/u).find((x) => x.startsWith(t)) || t; };
      // Title words learn only from tags flagged "affects words"; other tags touch the channel only.
      if (tg.length && tagScore < 0) {
        if (wordsNeg) { const vw = (1 + Math.min(-tagScore, 3)) * w; for (const t of tokens(h.title)) { regretRaw[t] = (regretRaw[t] || 0) + vw; example(t); } }
      } else if (!tg.length && vote === 'meh') {
        // a plain skip teaches the title words a little; "not my topic" / "bait" / "rage" teach them hard
        const vw = (1 + Math.min(whyWordsNeg, 2)) * w;
        for (const t of tokens(h.title)) { regretRaw[t] = (regretRaw[t] || 0) + vw; example(t); }
      } else if (comp >= 0.5) {
        // explicit judgements weigh more than plain behaviour
        const tw = (wordsPos ? 1 + Math.min(tagScore, 3) : vote === 'want' || vote === 'love' ? 2 + Math.min(whyWordsPos, 1) : 1) * w;
        for (const t of tokens(h.title)) { terms[t] = (terms[t] || 0) + tw; example(t); }
      } else if (comp < 0.15 && h.watched < 90 && h.duration >= 180) {
        // opened and abandoned within 90 s: a "regret" signal for these title words
        for (const t of tokens(h.title)) { regretRaw[t] = (regretRaw[t] || 0) + w; example(t); }
      }
    }
    for (const c of Object.values(channels)) {
      c.completion = c.w > 0 ? c.compW / c.w : 0;
      c.affinity = Math.round(100 * c.completion * (1 - 1 / (c.w + 1)));
      c.tagAvg = c.tagWsum > 0 ? Math.round((c.tagW / c.tagWsum) * 100) / 100 : null;
    }
    const keep = {};
    for (const [t, w] of Object.entries(terms)) if (w >= TERM_MIN_WEIGHT) keep[t] = { w: Math.round(w * 10) / 10, word: examples[t] };
    const regret = {};
    for (const [t, w] of Object.entries(regretRaw)) {
      const net = w - (terms[t] || 0);
      if (net >= 1) regret[t] = { w: Math.round(net * 10) / 10, word: examples[t] };
    }
    return { channels, byName, terms: keep, regret, votes, whys, voteScores, tagScores, tagsById, count: hist.length };
  }

  function rebuildProfile() {
    profile = buildProfile(history);
    gen++;
  }

  function channelProfile(key, name) {
    if (key && profile.channels[key]) return profile.channels[key];
    if (name) {
      const k = profile.byName[name.toLowerCase()];
      if (k && profile.channels[k]) return profile.channels[k];
      const nk = nameKey(name);
      if (profile.channels[nk]) return profile.channels[nk];
    }
    return null;
  }

  function channelBoost(key, name) {
    if (!S) return null;
    if (key && chIndex.byKey[key]) return chIndex.byKey[key];
    if (name && chIndex.byName[name.toLowerCase()]) return chIndex.byName[name.toLowerCase()];
    return null;
  }

  function indexChannels() {
    chIndex = { byKey: {}, byName: {} };
    if (!S) return;
    for (const [key, v] of Object.entries(S.channels || {})) {
      const entry = { key, name: v.name || key, boost: Number(v.boost) || 0 };
      chIndex.byKey[key] = entry;
      if (key.startsWith('name:')) chIndex.byName[key.slice(5)] = entry;
      if (v.name) chIndex.byName[String(v.name).toLowerCase()] = entry;
    }
  }

  // ---------- card parsing ----------
  function pageType() {
    const p = location.pathname;
    if (p === '/') return 'home';
    if (p.startsWith('/feed/subscriptions')) return 'subs';
    if (p.startsWith('/results')) return 'search';
    if (p.startsWith('/watch')) return 'related';
    if (p.startsWith('/@') || p.startsWith('/channel/') || p.startsWith('/c/') || p.startsWith('/user/')) return 'channel';
    return 'other';
  }

  function videoIdOf(card) {
    const a = card.querySelector('a[href*="/watch?v="], a[href^="/shorts/"]');
    const href = a ? a.getAttribute('href') || '' : '';
    let m = href.match(/[?&]v=([\w-]{6,})/);
    if (m) return { id: m[1], short: false };
    m = href.match(/^\/shorts\/([\w-]{6,})/);
    if (m) return { id: m[1], short: true };
    return { id: '', short: false };
  }

  function watchedPctOf(card) {
    for (const el of card.querySelectorAll('[style*="width"]')) {
      if (!el.closest('[id*="progress"], [class*="rogress"], yt-thumbnail-overlay-progress-bar-view-model')) continue;
      const w = parseFloat(el.style.width);
      if (!Number.isNaN(w) && String(el.style.width).includes('%')) return Math.round(w);
    }
    return 0;
  }

  function extract(card) {
    const { id, short: shortHref } = videoIdOf(card);
    if (!id) return null;
    let short = shortHref;

    const titleEl = card.querySelector('#video-title, .yt-lockup-metadata-view-model__title, .yt-lockup-metadata-view-model-wiz__title, h3 a, a[href*="/watch?v="][title], h3');
    let title = ((titleEl && (titleEl.getAttribute('title') || titleEl.textContent)) || '').replace(/\s+/g, ' ').trim();
    if (!title) {
      // Unknown layout: the longest text among the watch links is the title.
      for (const a of card.querySelectorAll('a[href*="/watch?v="], a[href^="/shorts/"]')) {
        const txt = (a.textContent || '').replace(/\s+/g, ' ').trim();
        if (txt.length > title.length && !/^\d+:\d{2}$/.test(txt)) title = txt;
      }
    }

    let channelName = '';
    let channelKey = '';
    for (const a of card.querySelectorAll('ytd-channel-name a, #channel-name a, a[href^="/@"], a[href^="/channel/"]')) {
      const key = channelKeyFromHref(a.getAttribute('href'));
      const txt = (a.textContent || '').trim();
      if (key && !channelKey) channelKey = key;
      if (txt && !channelName) channelName = txt;
      if (channelKey && channelName) break;
    }
    if (!channelName) {
      const t = card.querySelector('ytd-channel-name #text, #channel-name #text, yt-content-metadata-view-model .yt-content-metadata-view-model__metadata-row, .yt-content-metadata-view-model-wiz__metadata-row, yt-content-metadata-view-model');
      if (t) {
        channelName = (t.textContent || '').replace(/\s+/g, ' ').trim()
          .split(/[•·|]/)[0]
          .replace(/\s*▷.*$/, '')
          .replace(/\s+\d[\d.,]*\s*(K|M|B|тыс|млн|млрд)?\.?(\s|$).*$/, '')
          .replace(/\s+\d+\s*(mo|y|w|d|h|m|s|г|л|мес|нед|д|ч|мин|сек)\.?\s*(ago|назад).*$/i, '')
          .trim();
      }
    }

    let meta = '';
    for (const m of card.querySelectorAll('#metadata-line, yt-content-metadata-view-model, #metadata, .yt-lockup-metadata-view-model__metadata')) meta += ' ' + (m.textContent || '');
    meta = meta.replace(/\s+/g, ' ');

    let duration = null;
    let live = false;
    let upcoming = false;
    for (const b of card.querySelectorAll('ytd-thumbnail-overlay-time-status-renderer, yt-thumbnail-overlay-badge-view-model, yt-thumbnail-bottom-overlay-view-model, .yt-badge-shape__text, badge-shape, .badge-shape-wiz__text')) {
      const st = b.getAttribute('overlay-style');
      if (st === 'LIVE') live = true;
      else if (st === 'UPCOMING') upcoming = true;
      else if (st === 'SHORTS') short = true;
      const t = (b.textContent || '').trim();
      const dm = t.match(/(?:^|\s)(?:(\d+):)?(\d{1,2}):(\d{2})$/);
      if (dm) duration = (Number(dm[1]) || 0) * 3600 + Number(dm[2]) * 60 + Number(dm[3]);
      else if (/^(live|в эфире|прямой эфир)$/i.test(t)) live = true;
      else if (/^shorts$/i.test(t)) short = true;
    }
    if (/в эфире|watching now|зрител|\blive\b/i.test(meta)) live = true;
    if (/запланирован|scheduled|upcoming|премьера(?!\s+(состоялась|прошла))|premiere(?!d)/i.test(meta)) upcoming = true;

    const letters = title.match(/\p{L}/gu) || [];
    const upper = title.match(/\p{Lu}/gu) || [];
    return {
      id, title, channelName, channelKey, duration, live, upcoming, short,
      views: parseViews(meta),
      ageDays: parseAgeDays(meta),
      watchedPct: watchedPctOf(card),
      titleLen: title.length,
      capsRatio: letters.length >= 8 ? Math.round((upper.length / letters.length) * 100) / 100 : 0,
      exclam: (title.match(/!/g) || []).length,
      emoji: (title.match(/\p{Extended_Pictographic}/gu) || []).length,
    };
  }

  // ---------- scoring ----------
  function score(c, page) {
    const prof = channelProfile(c.channelKey, c.channelName);
    let hits = 0;
    let regretHits = 0;
    for (const t of tokens(c.title)) {
      if (profile.terms[t]) hits++;
      if (profile.regret && profile.regret[t]) regretHits++;
    }
    const lower = c.title.toLowerCase();
    const countList = (list) => (list || []).reduce((n, w) => (w && lower.includes(String(w).toLowerCase()) ? n + 1 : n), 0);
    const ctx = {
      page,
      interestHits: countList(S.interests),
      avoidHits: countList(S.avoid),
      baitHits: countList(S.baitWords),
      regretHits,
      viewsPerDay: c.views === null || c.ageDays === null ? null : Math.round(c.views / Math.max(c.ageDays, 0.1)),
      vote: (profile.votes && profile.votes[c.id]) || 'none',
      voteScore: profile.voteScores && c.id in profile.voteScores ? profile.voteScores[c.id] : null,
      voteWhy: ((profile.whys && profile.whys[c.id]) || []).join(' '),
      tagScore: profile.tagScores && c.id in profile.tagScores ? profile.tagScores[c.id] : null,
      channelTagAvg: prof && prof.tagAvg !== null && prof.tagAvg !== undefined ? prof.tagAvg : null,
      channelTagged: prof ? prof.tagN || 0 : 0,
      title: c.title,
      channel: c.channelName,
      durationMin: c.duration === null ? null : Math.round((c.duration / 60) * 10) / 10,
      views: c.views,
      ageDays: c.ageDays,
      watchedPct: c.watchedPct,
      live: c.live,
      upcoming: c.upcoming,
      short: c.short,
      titleLen: c.titleLen,
      capsRatio: c.capsRatio,
      exclam: c.exclam,
      emoji: c.emoji,
      channelAffinity: prof ? prof.affinity : null,
      channelWatched: prof ? prof.n : 0,
      channelCompletion: prof ? Math.round(prof.completion * 100) : null,
      keywordHits: hits,
    };
    let total = 0;
    const why = [];
    const boost = channelBoost(c.channelKey, c.channelName);
    if (boost && boost.boost) {
      total += boost.boost;
      why.push(`channel: ${boost.boost > 0 ? '+' : ''}${boost.boost}`);
    }
    for (const r of S.rules || []) {
      if (!r.enabled) continue;
      if (!(r.when || []).every((w) => cmp(ctx[w.key], w.op, w.value))) continue;
      const n = Number(r.score) || 0;
      total += n;
      why.push(`${r.name || '(unnamed)'}: ${n > 0 ? '+' : ''}${n}`);
    }
    return { total, why, ctx };
  }

  function clearCard(card) {
    if (card.hasAttribute('data-mytube-rec')) card.removeAttribute('data-mytube-rec');
    if (card.hasAttribute('data-mytube-score')) card.removeAttribute('data-mytube-score');
    if (card.hasAttribute('data-mytube-explore')) card.removeAttribute('data-mytube-explore');
    if (card.style.order) card.style.order = '';
    for (const b of card.querySelectorAll(':scope > .mytube-score, .mytube-bar, .mytube-why')) b.remove();
  }

  // 👍 / 👎 on the card: ±20 to the channel boost, saved to settings (content.js re-applies).
  let revealed = false;   // "show hidden" pressed on this page
  const log = (type, data) => { if (typeof MYTUBE_LOG !== 'undefined') MYTUBE_LOG.event(type, data); };
  let navId = 0;
  const seen = new Set();   // impressions already logged on this page visit

  function feedback(key, name, delta, videoId) {
    if (!key && !name) return;
    log('feedback', { channelKey: key || nameKey(name), channelName: name, delta, videoId: videoId || '', source: 'card' });
    mytubeLoad().then((s) => {
      const k = key || nameKey(name);
      const prev = s.recs.channels[k];
      s.recs.channels[k] = { name: name || k, boost: (prev ? prev.boost : 0) + delta };
      return mytubeSave(s);
    });
  }

  // Vote on a video from the card bar. Stored on the history entry (one per video) so the
  // profile learns from it like from a finished / abandoned watch. "love" also boosts the channel,
  // "channel" blocks it; switching or undoing a vote reverts its boost.
  const VOTE_BOOST = { love: 20, channel: -1000 };
  function vote(c, kind, page) {
    if (!c || !c.id) return;
    let e = history.find((h) => h.id === c.id);
    if (!e) {
      e = { id: c.id, title: '', author: '', key: '', duration: 0, watched: 0, at: 0 };
      history.push(e);
      if (history.length > HISTORY_MAX) history.splice(0, history.length - HISTORY_MAX);
    }
    const same = e.vote === kind;
    const prev = e.vote;
    e.vote = same ? undefined : kind;
    if (!e.vote) delete e.vote;
    delete e.why;   // reasons belong to the vote they were picked for
    e.at = Date.now();
    if (!e.title && c.title) e.title = c.title;
    if (!e.author && c.channelName) e.author = c.channelName;
    if (!e.key && c.channelKey) e.key = c.channelKey;
    if (c.duration && !e.duration) e.duration = c.duration;
    log('vote', { videoId: c.id, vote: same ? 'none' : kind, why: [], title: c.title, channelKey: c.channelKey, channelName: c.channelName, page });
    const delta = (e.vote ? VOTE_BOOST[e.vote] || 0 : 0) - (prev ? VOTE_BOOST[prev] || 0 : 0);
    if (delta) feedback(c.channelKey, c.channelName, delta, c.id);
    saveHistory();
    rebuildProfile();
    schedule(0);
  }

  // Toggles a reason under the current vote (the "why?" row). Reasons are card tags from settings.
  function why(c, id, page) {
    if (!c || !c.id) return;
    const e = history.find((h) => h.id === c.id);
    if (!e || !e.vote) return;
    const cur = new Set(Array.isArray(e.why) ? e.why : []);
    if (cur.has(id)) cur.delete(id); else cur.add(id);
    e.why = [...cur];
    if (!e.why.length) delete e.why;
    e.at = Date.now();
    log('vote', { videoId: c.id, vote: e.vote, why: e.why || [], title: c.title, channelKey: c.channelKey, channelName: c.channelName, page });
    saveHistory();
    rebuildProfile();
    schedule(0);
  }

  // The thumbnail block of a card in any layout: known containers first, then the watch link that holds the image.
  function findThumb(card) {
    const known = card.querySelector('ytd-thumbnail, .yt-lockup-view-model__content-image, .yt-lockup-view-model-wiz__content-image, a#thumbnail');
    if (known) return known;
    const img = card.querySelector('img, yt-thumbnail-view-model, yt-image');
    if (!img) return null;
    const a = img.closest('a[href*="/watch?v="], a[href^="/shorts/"]');
    if (!a) return null;
    // climb while the parent holds nothing but this link (wrapper divs), to insert below the whole block
    let el = a;
    while (el.parentElement && el.parentElement !== card && el.parentElement.children.length === 1) el = el.parentElement;
    return el;
  }

  // [kind, icon, label, tooltip]; null = separator between "this video" and "this channel".
  // After want / skip a second row asks why (card tags from settings).
  const BAR = [
    ['want', '👍', 'want', 'Want this. Counts as a finished video: these title words go up. Then pick why.'],
    ['meh', '👎', 'skip', 'Not for me. Counts as an abandoned video. Then pick why: the reason decides what is learned.'],
    null,
    ['love', '❤', 'more', 'More from this channel: +20 to its boost, video counts as finished.'],
    ['channel', '⛔', 'block', 'Never show this channel again (−1000). Click again to undo.'],
  ];

  function ensureBar(card, c, page) {
    let bar = card.querySelector('.mytube-bar');
    if (!S.feedback) { for (const el of card.querySelectorAll('.mytube-bar, .mytube-why')) el.remove(); return; }
    if (!bar) {
      const thumb = findThumb(card);
      if (!thumb || !thumb.parentElement) return;
      bar = document.createElement('div');
      bar.className = 'mytube-bar';
      for (const item of BAR) {
        if (!item) { const sep = document.createElement('span'); sep.className = 'sep'; bar.appendChild(sep); continue; }
        const [kind, icon, txt, title] = item;
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.vote = kind;
        const i = document.createElement('span'); i.className = 'i'; i.textContent = icon;
        const t = document.createElement('span'); t.className = 't'; t.textContent = txt;
        b.append(i, t);
        b.title = title;
        b.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const hit = cache.get(card);
          vote(hit ? hit.c : c, kind, page);
        });
        bar.appendChild(b);
      }
      thumb.insertAdjacentElement('afterend', bar);
    }
    const current = (profile.votes && profile.votes[c.id]) || '';
    for (const b of bar.querySelectorAll('button')) b.classList.toggle('on', b.dataset.vote === current);
    ensureWhy(card, bar, c, page, current);
  }

  // Second row under the bar: reasons for the current vote. Rebuilt when the vote or the list changes.
  function ensureWhy(card, bar, c, page, current) {
    const next = bar.nextElementSibling;
    let row = next && next.classList.contains('mytube-why') ? next : null;
    const defs = (S.cardTags || []).filter((t) => (current === 'want' ? t.weight > 0 : t.weight <= 0));
    if (!(current === 'want' || current === 'meh') || !defs.length) { if (row) row.remove(); return; }
    const key = current + '|' + defs.map((t) => t.id + ':' + t.label + ':' + t.weight).join('|');
    if (row && row.dataset.key !== key) { row.remove(); row = null; }
    if (!row) {
      row = document.createElement('div');
      row.className = 'mytube-why';
      row.dataset.key = key;
      const lbl = document.createElement('span');
      lbl.className = 'lbl';
      lbl.textContent = 'why?';
      row.appendChild(lbl);
      for (const t of defs) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.why = t.id;
        b.dataset.sign = t.weight > 0 ? 'pos' : t.weight < 0 ? 'neg' : 'zero';
        b.textContent = t.label;
        b.title = `${t.weight > 0 ? '+' : ''}${t.weight}${t.words ? ', also teaches title words' : t.weight ? ', channel only' : ', recorded only'}`;
        b.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const hit = cache.get(card);
          why(hit ? hit.c : c, t.id, page);
        });
        row.appendChild(b);
      }
      bar.insertAdjacentElement('afterend', row);
    }
    const picked = new Set((profile.whys && profile.whys[c.id]) || []);
    for (const b of row.querySelectorAll('button')) b.classList.toggle('on', picked.has(b.dataset.why));
  }

  // Allow-list mode needs at least one source of positive signals, otherwise everything
  // would be hidden on a fresh profile: interests, a boosted channel, or two channels you finish.
  function gateReady(cfg, prof) {
    if (cfg.interests && cfg.interests.length) return true;
    if (Object.values(cfg.channels || {}).some((ch) => Number(ch.boost) > 0)) return true;
    return Object.values((prof && prof.channels) || {}).filter((ch) => ch.affinity >= 60).length >= 2;
  }
  let gateOn = false;   // computed once per scan

  // Per-scan variety state, cards are visited in DOM order so decisions stay stable as the feed grows.
  let mix = { shown: {}, seen: 0, explored: 0 };

  function applyCard(card, res, page, c) {
    const s = res.total;
    const gate = gateOn && S.onlyPositive && S.onlyPositive[page];
    let state = s < S.hideBelow ? 'hide' : s < S.dimBelow ? 'dim' : '';
    let note = '';
    if (gate && state !== 'hide') {
      mix.seen++;
      const ch = c.channelKey || c.channelName || '';
      const n = ch ? mix.shown[ch] || 0 : 0;
      const wanted = profile.votes && (profile.votes[c.id] === 'want' || profile.votes[c.id] === 'love');
      const cap = Number(S.perChannel) || 0;
      if (s <= 0) {
        // Exploration: a neutral card from a channel not on screen yet, up to explore % of the feed.
        const share = Number(S.explore) || 0;
        if (state === '' && ch && !n && share > 0 && mix.explored * 100 < share * mix.seen) {
          mix.explored++;
          note = 'explore: new channel';
        } else { state = 'hide'; note = 'no positive reason'; }
      } else if (cap && ch && n >= cap && !wanted) {
        state = 'hide';
        note = `channel cap: ${cap} per page`;
      }
      if (state !== 'hide' && ch) mix.shown[ch] = n + 1;
    }
    if (note === 'explore: new channel') card.setAttribute('data-mytube-explore', '');
    else if (card.hasAttribute('data-mytube-explore')) card.removeAttribute('data-mytube-explore');
    const shown = state === 'hide' && revealed ? 'dim' : state;
    if (shown) card.setAttribute('data-mytube-rec', shown);
    else if (card.hasAttribute('data-mytube-rec')) card.removeAttribute('data-mytube-rec');
    ensureBar(card, c, page);

    const sortable = S.sort && (page === 'home' || page === 'subs') && card.localName === 'ytd-rich-item-renderer';
    const order = sortable ? String(-Math.round(s)) : '';
    if (card.style.order !== order) card.style.order = order;

    let badge = card.querySelector(':scope > .mytube-score');
    if (S.showScore) {
      card.setAttribute('data-mytube-score', String(s));
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'mytube-score';
        card.appendChild(badge);
      }
      badge.textContent = (s > 0 ? '+' : '') + s;
      badge.className = 'mytube-score' + (s < 0 ? ' neg' : s > 0 ? ' pos' : '');
      const why = note ? [...res.why, note] : res.why;
      badge.title = why.length ? why.join('\n') : 'No rule matched';
    } else {
      if (card.hasAttribute('data-mytube-score')) card.removeAttribute('data-mytube-score');
      if (badge) badge.remove();
    }
    return state;
  }

  // ---------- tag bar on the watch page ----------
  let askFor = '';   // videoId for which the bar should ask (80 % watched or ended)

  function watchTitle() {
    const h1 = document.querySelector('ytd-watch-metadata h1, #title h1, h1.ytd-watch-metadata');
    const t = h1 ? (h1.textContent || '').replace(/\s+/g, ' ').trim() : '';
    return t || document.title.replace(/\s*-\s*YouTube\s*$/, '').trim();
  }

  // Toggles a tag on the current video. Stored on the history entry as tags[].
  function toggleTag(tagId) {
    const id = new URLSearchParams(location.search).get('v') || '';
    if (!id) return;
    const ch = currentChannel(id);
    let e = history.find((h) => h.id === id);
    if (!e) {
      e = { id, title: '', author: '', key: '', duration: 0, watched: 0, at: 0 };
      history.push(e);
      if (history.length > HISTORY_MAX) history.splice(0, history.length - HISTORY_MAX);
    }
    const cur = new Set(tagsOf(e));
    if (cur.has(tagId)) cur.delete(tagId); else cur.add(tagId);
    e.tags = [...cur];
    delete e.verdict;
    e.at = Date.now();
    if (!e.title) e.title = watchTitle();
    if (ch) { if (ch.key && !e.key) e.key = ch.key; if (ch.name && !e.author) e.author = ch.name; }
    const score = e.tags.reduce((n, t) => { const d = (S.tags || []).find((x) => x.id === t); return n + (d ? Number(d.weight) || 0 : 0); }, 0);
    log('tags', { videoId: id, tags: e.tags, tagScore: score, title: e.title, channelKey: e.key, channelName: e.author, watched: e.watched, duration: e.duration });
    saveHistory();
    rebuildProfile();
    renderTagBar();
  }

  function renderTagBar() {
    const id = location.pathname.startsWith('/watch') ? new URLSearchParams(location.search).get('v') || '' : '';
    let bar = document.getElementById('mytube-tags');
    if (!id || !S || !S.enabled || !S.tagBar || !(S.tags || []).length) { if (bar) bar.remove(); return; }
    const defsKey = S.tags.map((t) => t.id + ':' + t.label + ':' + t.weight).join('|');
    if (bar && bar.dataset.defs !== defsKey) { bar.remove(); bar = null; }
    if (!bar) {
      const host = document.querySelector('ytd-watch-flexy #below, ytd-watch-flexy #primary-inner');
      const meta = host && host.querySelector('ytd-watch-metadata');
      if (!host) return;
      bar = document.createElement('div');
      bar.id = 'mytube-tags';
      bar.dataset.defs = defsKey;
      const label = document.createElement('span');
      label.className = 'lbl';
      bar.appendChild(label);
      // Grouped by sign, user order kept inside a group: good · neutral · wrong.
      const signOf = (t) => (t.weight > 0 ? 'pos' : t.weight < 0 ? 'neg' : 'zero');
      const groups = [['pos', 'good'], ['zero', ''], ['neg', 'wrong']];
      let first = true;
      for (const [sign, name] of groups) {
        const tags = S.tags.filter((t) => signOf(t) === sign);
        if (!tags.length) continue;
        if (!first) { const sep = document.createElement('span'); sep.className = 'sep'; bar.appendChild(sep); }
        first = false;
        if (name) { const g = document.createElement('span'); g.className = 'grp'; g.textContent = name; bar.appendChild(g); }
        for (const t of tags) {
          const b = document.createElement('button');
          b.type = 'button';
          b.dataset.tag = t.id;
          b.dataset.sign = sign;
          b.textContent = t.label;
          b.title = `${t.weight > 0 ? '+' : ''}${t.weight}${t.words ? ', also teaches title words' : ', channel only'}`;
          b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); toggleTag(t.id); });
          bar.appendChild(b);
        }
      }
      if (meta) meta.insertAdjacentElement('beforebegin', bar); else host.prepend(bar);
    }
    const current = new Set((profile.tagsById && profile.tagsById[id]) || []);
    for (const b of bar.querySelectorAll('button')) b.classList.toggle('on', current.has(b.dataset.tag));
    const ask = !current.size && askFor === id;
    bar.classList.toggle('ask', ask);
    bar.querySelector('.lbl').textContent = current.size ? 'Tags' : ask ? 'How was it?' : 'MyTube';
  }

  function askVerdict(id) {
    if (askFor === id) return;
    askFor = id;
    renderTagBar();
  }

  function scan() {
    if (!S || !S.enabled) return;
    const page = pageType();
    if (page === 'related') renderTagBar(); else { const vb = document.getElementById('mytube-tags'); if (vb) vb.remove(); }
    const active = !SKIP_PATH.test(location.pathname) && !!S.pages[page];
    gateOn = gateReady(S, profile);
    mix = { shown: {}, seen: 0, explored: 0 };
    const counts = { scored: 0, hidden: 0, dimmed: 0, cards: 0, titled: 0, bars: 0 };
    for (const card of document.querySelectorAll(CARD_SEL)) {
      if (card.parentElement && card.parentElement.closest(CARD_SEL)) continue; // nested card
      if (card.closest('ytd-playlist-panel-renderer, ytd-watch-flexy #playlist')) continue;
      if (!active) { clearCard(card); continue; }
      const { id } = videoIdOf(card);
      if (!id) { clearCard(card); continue; }
      counts.cards++;
      const sig = `${gen}|${page}|${id}|${watchedPctOf(card)}|${(profile.votes && profile.votes[id]) || ''}|${((profile.whys && profile.whys[id]) || []).join(',')}`;
      let hit = cache.get(card);
      if (!hit || hit.sig !== sig || hit.titleLen === 0) {
        const c = extract(card);
        if (!c) { clearCard(card); continue; }
        hit = { sig, res: score(c, page), titleLen: c.titleLen, c };
        cache.set(card, hit);
      }
      const state = applyCard(card, hit.res, page, hit.c);
      counts.scored++;
      if (hit.c.title) counts.titled++;
      if (card.querySelector('.mytube-bar')) counts.bars++;
      if (state === 'hide') counts.hidden++;
      else if (state === 'dim') counts.dimmed++;
      const seenKey = navId + '|' + id;
      if (!seen.has(seenKey) && hit.c.title) {
        seen.add(seenKey);
        const c = hit.c;
        const img = card.querySelector('img');
        log('impression', {
          videoId: id, page, pos: counts.scored, title: c.title, channelKey: c.channelKey, channelName: c.channelName,
          duration: c.duration, views: c.views, ageDays: c.ageDays, watchedPct: c.watchedPct, live: c.live, upcoming: c.upcoming, short: c.short,
          score: hit.res.total, why: hit.res.why, state: state || 'shown', thumb: img && img.src && !img.src.startsWith('data:') ? img.src : '',
        });
      }
    }
    stats = counts;
    updateChip(active && S.hiddenChip ? counts.hidden : 0);
  }

  // Small fixed chip: "MyTube: N hidden · show". Toggles revealing hidden cards as dimmed.
  function updateChip(n) {
    let chip = document.getElementById('mytube-chip');
    if (!n) { if (chip) chip.remove(); return; }
    if (!chip) {
      chip = document.createElement('button');
      chip.id = 'mytube-chip';
      chip.type = 'button';
      chip.addEventListener('click', () => { revealed = !revealed; log('reveal', { page: pageType(), hidden: stats.hidden, on: revealed }); gen++; scan(); });
      document.documentElement.appendChild(chip);
    }
    const gated = gateOn && S.onlyPositive && S.onlyPositive[pageType()];
    chip.textContent = `MyTube: ${n} hidden${gated ? ' (allow-list)' : ''} · ${revealed ? 'hide' : 'show'}`;
    chip.title = gated ? 'Allow-list mode: only cards with a positive score are shown. Add interests or boost channels in options.' : '';
    chip.classList.toggle('on', revealed);
  }

  function schedule(ms) {
    clearTimeout(timer);
    timer = setTimeout(scan, ms === undefined ? 250 : ms);
  }

  function clearAll() {
    for (const card of document.querySelectorAll(CARD_SEL)) clearCard(card);
    stats = { scored: 0, hidden: 0, dimmed: 0 };
    updateChip(0);
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const el = document.createElement('style');
    el.id = STYLE_ID;
    el.textContent = CSS;
    (document.head || document.documentElement).appendChild(el);
  }

  function onNavigate() { revealed = false; navId++; seen.clear(); schedule(100); }

  // Clicks on cards → "click" events with the card's score at the time (attached in startObserver).
  function onCardClick(e) {
    const a = e.target && e.target.closest && e.target.closest('a[href*="/watch?v="], a[href^="/shorts/"]');
    if (!a) return;
    const card = a.closest(CARD_SEL);
    if (!card) return;
    const { id } = videoIdOf(card);
    if (!id) return;
    const hit = cache.get(card);
    log('click', { videoId: id, page: pageType(), score: hit ? hit.res.total : null, state: card.getAttribute('data-mytube-rec') || 'shown', title: hit && hit.c ? hit.c.title : '', channelKey: hit && hit.c ? hit.c.channelKey : '' });
  }

  function startObserver() {
    if (observer) return;
    observer = new MutationObserver(() => schedule());
    const start = () => observer && observer.observe(document.body, { childList: true, subtree: true });
    if (document.body) start();
    else document.addEventListener('DOMContentLoaded', start, { once: true });
    document.addEventListener('yt-navigate-finish', onNavigate);
    document.addEventListener('click', onCardClick, true);
  }

  function stopObserver() {
    if (!observer) return;
    observer.disconnect();
    observer = null;
    document.removeEventListener('yt-navigate-finish', onNavigate);
    document.removeEventListener('click', onCardClick, true);
  }

  // ---------- watch history ----------
  function loadHistory() {
    if (historyLoaded) return;
    historyLoaded = true;
    chrome.storage.local.get('history', (d) => {
      history = Array.isArray(d && d.history) ? d.history : [];
      rebuildProfile();
      schedule();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.history) return;
      history = Array.isArray(changes.history.newValue) ? changes.history.newValue : [];
      clearTimeout(profileTimer);
      profileTimer = setTimeout(() => { rebuildProfile(); schedule(); }, 1000);
    });
  }

  function saveHistory() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => chrome.storage.local.set({ history }), 2000);
  }

  // Channel of the current watch page (key + name), if that video is open.
  function currentChannel(videoId) {
    if (!location.pathname.startsWith('/watch')) return null;
    if (videoId && new URLSearchParams(location.search).get('v') !== videoId) return null;
    const owner = document.querySelector('ytd-watch-flexy ytd-video-owner-renderer, ytd-watch-flexy #owner');
    if (!owner) return null;
    let key = '';
    let name = '';
    for (const a of owner.querySelectorAll('ytd-channel-name a, a[href^="/@"], a[href^="/channel/"]')) {
      if (!key) key = channelKeyFromHref(a.getAttribute('href'));
      if (!name) name = (a.textContent || '').trim();
    }
    if (!name) { const t = owner.querySelector('ytd-channel-name #text'); if (t) name = t.textContent.trim(); }
    if (!key && !name) return null;
    return { key: key || nameKey(name), name };
  }

  // rec: { id, title, author, duration, watched } — watched = seconds since the last report.
  function recordWatch(rec) {
    if (!S || !S.learn || !S.learn.enabled) return;
    if (!rec || !rec.id || !(Number(rec.watched) > 0)) return;
    const ch = currentChannel(rec.id);
    let e = history.find((h) => h.id === rec.id);
    if (!e) {
      e = { id: rec.id, title: '', author: '', key: '', duration: 0, watched: 0, at: 0 };
      history.push(e);
      if (history.length > HISTORY_MAX) history.splice(0, history.length - HISTORY_MAX);
    }
    e.watched = Math.round(e.watched + Number(rec.watched));
    e.at = Date.now();
    if (Number(rec.duration) > 0) e.duration = Math.round(Number(rec.duration));
    if (rec.title) e.title = String(rec.title);
    if (rec.author) e.author = String(rec.author);
    if (ch) { if (ch.key) e.key = ch.key; if (ch.name) e.author = ch.name; }
    saveHistory();
    clearTimeout(profileTimer);
    profileTimer = setTimeout(() => { rebuildProfile(); schedule(); }, 1000);
  }

  // Scores a card-like object with the given settings and profile (used by the options preview).
  function scoreWith(cfg, c, page, prof) {
    const savedS = S, savedIdx = chIndex, savedProf = profile;
    S = cfg; indexChannels(); reCache.clear();
    if (prof) profile = prof;
    try {
      const letters = c.title.match(/\p{L}/gu) || [];
      const upper = c.title.match(/\p{Lu}/gu) || [];
      return score({
        id: c.id || 'x', title: c.title, channelName: c.channelName || '', channelKey: c.channelKey || '',
        duration: c.duration === undefined ? null : c.duration, live: !!c.live, upcoming: !!c.upcoming, short: !!c.short,
        views: c.views === undefined ? null : c.views, ageDays: c.ageDays === undefined ? null : c.ageDays,
        watchedPct: c.watchedPct || 0, titleLen: c.title.length,
        capsRatio: letters.length >= 8 ? Math.round((upper.length / letters.length) * 100) / 100 : 0,
        exclam: (c.title.match(/!/g) || []).length,
        emoji: (c.title.match(/\p{Extended_Pictographic}/gu) || []).length,
      }, page);
    } finally {
      S = savedS; chIndex = savedIdx; profile = savedProf; reCache.clear();
    }
  }

  // ---------- public API ----------
  function setSettings(recs, globallyEnabled) {
    S = recs;
    indexChannels();
    reCache.clear();
    gen++;
    const on = !!(S && S.enabled && globallyEnabled !== false);
    if (on) {
      ensureStyle();
      loadHistory();
      startObserver();
      schedule(50);
    } else {
      stopObserver();
      clearTimeout(timer);
      clearAll();
    }
  }

  function status() {
    const ch = currentChannel();
    let channel = null;
    if (ch) {
      const b = channelBoost(ch.key, ch.name);
      const p = channelProfile(ch.key, ch.name);
      channel = {
        key: ch.key, name: ch.name, boost: b ? b.boost : 0,
        affinity: p ? p.affinity : null, watched: p ? p.n : 0, completion: p ? Math.round(p.completion * 100) : null,
      };
    }
    return { enabled: !!(S && S.enabled), page: pageType(), ...stats, channel, historyCount: history.length };
  }

  return {
    setSettings, recordWatch, status, schedule, buildProfile, normalizeChannelInput, scoreWith, currentChannel, gateReady, askVerdict, KEYS: MYTUBE_RECS_KEYS,
    // internals, for tests and console debugging
    _: { parseViews, parseAgeDays, tokens, cmp, extract, score, channelKeyFromHref },
  };
})();
