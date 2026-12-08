// Recommendations. Every video card gets a score: channel boost plus every matching rule
// (settings.recs.rules, additive). Below the thresholds a card is dimmed or hidden;
// feeds can optionally be sorted by score.
//
// The profile is built locally from watch history: player.js reports seconds actually
// watched, content.js forwards them here, and channel affinity/completion and title
// keywords are derived. Opt-in AI assessment sends the selected card and its signals to the background.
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
  { k: 'vote', t: 'enum', l: 'My vote on this video (card bar)', values: ['none', 'want', 'love', 'meh', 'seen', 'later', 'repeat', 'hide', 'channel'] },
  { k: 'voteScore', t: 'number', l: 'Vote plus reason weights on this video (card bar)' },
  { k: 'voteWhy', t: 'string', l: 'Reason ids picked on the card bar (space separated)' },
  { k: 'tagScore', t: 'number', l: 'Sum of my tag weights on this video (watch page)' },
  { k: 'channelTagAvg', t: 'number', l: 'Average tag score of the channel, −3…3' },
  { k: 'channelTagged', t: 'number', l: 'How many videos of the channel I tagged' },
];

const MYTUBE_RECS = (() => {
  const STYLE_ID = 'mytube-recs-style';
  const CARD_SEL = 'ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer, ytd-compact-video-renderer, yt-lockup-view-model, ytd-reel-item-renderer, ytm-shorts-lockup-view-model';
  const NON_FEED = 'ytd-watch-flexy, ytd-watch-grid, ytd-watch-next-secondary-results-renderer, #secondary, #related, #movie_player, ytd-miniplayer, ytd-shorts, ytd-reel-video-renderer, ytd-playlist-panel-renderer, ytd-popup-container, [hidden], [inert], [aria-hidden="true"]';
  const OWN_UI = '.mytube-bar, .mytube-why, .mytube-ai, .mytube-visual-info, .mytube-score, canvas.mytube-replay-frame, #mytube-tags, #mytube-review-tools, #mytube-watch-ai, #mytube-feedback-notice';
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
html[data-mytube-screening]:not([data-mytube-read-layout]) :is(${CARD_SEL}):not([data-mytube-ready], :is(${CARD_SEL}) *, :is(${NON_FEED}), :is(${NON_FEED}) *){visibility:hidden!important;opacity:0!important;pointer-events:none!important}
html:not([data-mytube-read-layout]) [data-mytube-rec="hide"],[data-mytube-rec="hide"][data-mytube-ai-exit]{display:none!important}
html[data-mytube-read-layout] [data-mytube-rec="hide"]:not([data-mytube-ai-exit]){position:absolute!important}
html:not([data-mytube-read-layout]) [data-mytube-visual-wait] :is(ytd-thumbnail,yt-thumbnail-view-model,a#thumbnail,a[href*="/watch?"],a[href^="/shorts/"]) img,
html:not([data-mytube-read-layout]) [data-mytube-visual-wait] canvas.mytube-replay-frame,
[data-mytube-visual-wait] :is(video,ytd-moving-thumbnail-renderer,yt-moving-thumbnail-renderer){opacity:0!important}
.mytube-visual-info{margin:4px 0;color:var(--yt-spec-text-secondary,inherit);font:12px/1.4 system-ui,Segoe UI,sans-serif;overflow-wrap:anywhere}
.mytube-visual-info button{color:var(--yt-spec-call-to-action,#3ea6ff);background:none;border:0;cursor:pointer;font:inherit}
@media (prefers-reduced-motion:no-preference){
  [data-mytube-rec="hide"][data-mytube-ai-exit]{opacity:0!important;transition:opacity 140ms ease-out,display 140ms allow-discrete}
}
[data-mytube-rec="dim"]:not(:hover):not(:focus-within) :is(ytd-thumbnail,yt-thumbnail-view-model,a#thumbnail,a[href*="/watch?"],a[href^="/shorts/"]) :is(img,video),
[data-mytube-rec="dim"]:not(:hover):not(:focus-within) canvas.mytube-replay-frame{opacity:.35;filter:grayscale(.8)}
[data-mytube-explore] a#thumbnail{outline:2px dashed rgba(62,166,255,.55);outline-offset:-2px;border-radius:12px}
[data-mytube-score]{position:relative}
.mytube-score{position:absolute;top:6px;left:6px;z-index:10;background:rgba(30,30,30,.85);color:#fff;font:600 11px/1 system-ui,Segoe UI,sans-serif;padding:4px 6px;border-radius:4px;cursor:help;white-space:pre}
.mytube-score.neg{background:rgba(170,40,40,.9)}
.mytube-score.pos{background:rgba(40,130,70,.9)}
.mytube-ai{font:12px/1.45 system-ui,sans-serif;color:var(--yt-spec-text-secondary);margin:4px 0}
.mytube-ai button,.mytube-ai summary{font:inherit;color:var(--yt-spec-text-primary);cursor:pointer}
.mytube-ai button{background:transparent;border:1px solid var(--yt-spec-10-percent-layer);border-radius:6px;padding:3px 8px}
.mytube-ai button:disabled{cursor:default}
.mytube-ai p{margin:3px 0;overflow-wrap:anywhere}
:is(.mytube-bar,.mytube-why,.mytube-visual-info,.mytube-ai){
  color-scheme:light dark;
  --mt-surface:light-dark(#fff,#212121);--mt-fg:light-dark(#161616,#f5f5f5);--mt-muted:light-dark(#4f5358,#c2c6ca);
  --mt-control:light-dark(#f0f1f2,#333538);--mt-hover:light-dark(#e2e5e8,#494d52);--mt-line:light-dark(#b8bdc2,#5c6065);
  --mt-accent:light-dark(#185c9d,#9ccaff);--mt-on:light-dark(#fff,#12171b);
}
html[dark] :is(.mytube-bar,.mytube-why,.mytube-visual-info,.mytube-ai),
html[data-umbra="on"] :is(.mytube-bar,.mytube-why,.mytube-visual-info,.mytube-ai){color-scheme:dark}
.mytube-bar{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1.5fr) 30px;gap:3px;margin:5px 0 3px}
.mytube-bar,.mytube-why,.mytube-visual-info,.mytube-ai{font:500 12px/1.4 Roboto,Arial,sans-serif;color:var(--mt-fg)}
.mytube-bar button,.mytube-why button{box-sizing:border-box;min-width:0;min-height:28px;margin:0;padding:3px 6px;border:0;border-radius:7px;cursor:pointer;color:var(--mt-fg);background:var(--mt-control);font:inherit;text-align:center}
.mytube-bar button{padding-inline:2px;overflow-wrap:anywhere}
.mytube-bar button[data-vote="more"]{background:transparent;color:var(--mt-muted);font-size:18px;line-height:1}
.mytube-bar button:hover,.mytube-why button:hover{background:var(--mt-hover)}
.mytube-bar button.on,.mytube-why button.on,.mytube-why button[aria-selected=true]{background:var(--mt-accent);color:var(--mt-on)}
:is(.mytube-bar,.mytube-why,.mytube-visual-info) :is(button,input):focus-visible{outline:2px solid var(--mt-accent);outline-offset:2px}
.mytube-why{display:flex;flex-wrap:wrap;gap:3px;margin:0 0 5px}
.mytube-why[data-picker]{display:block;box-sizing:border-box;min-width:0;padding:9px;border:1px solid var(--mt-line);border-radius:12px;background:var(--mt-surface);color:var(--mt-fg)}
.mytube-why :is(label,fieldset,legend,[role=tabpanel]){color:var(--mt-fg);font:inherit}
.mytube-why fieldset{min-width:0;margin:6px 0;padding:0;border:0}
.mytube-why legend{padding:0;margin-bottom:3px;font-weight:600}
.mytube-why .tabs,.mytube-why .actions,.mytube-why .choices{display:flex;align-items:center;flex-wrap:wrap;gap:3px 6px}
.mytube-why .tabs{gap:2px;padding-bottom:7px;border-bottom:1px solid var(--mt-line)}
.mytube-why .tabs button{padding-inline:4px;flex:1}
.mytube-why .choices label,.mytube-why .strict{display:inline-flex;align-items:center;gap:5px;min-height:26px;cursor:pointer;overflow-wrap:anywhere}
.mytube-why input[type=checkbox]{margin:0;accent-color:var(--mt-accent)}
.mytube-why .strict{font-weight:600}
.mytube-why .note{display:grid;gap:3px;margin:7px 0;font-weight:600}
.mytube-why .note input{box-sizing:border-box;min-width:0;width:100%;padding:6px 7px;border:1px solid var(--mt-line);border-radius:6px;background:var(--mt-surface);color:var(--mt-fg);font:inherit;font-weight:400}
.mytube-why .note input::placeholder{color:var(--mt-muted);opacity:1}
.mytube-why .hint{display:block;margin:2px 0 6px;color:var(--mt-muted);font-size:11px}
.mytube-why .actions{padding-top:6px;border-top:1px solid var(--mt-line)}
.mytube-why .quick{padding-top:6px}
.mytube-why .quick button{font-size:11px}
.mytube-why button[data-choice=meh]:enabled{background:var(--mt-accent);color:var(--mt-on);font-weight:600}
.mytube-why button:disabled{color:var(--mt-muted);cursor:default}
.mytube-why [hidden]{display:none!important}
.mytube-visual-info,.mytube-ai:not(:empty){background:var(--mt-surface);color:var(--mt-fg);border-radius:6px;padding:4px 6px}
.mytube-visual-info button,.mytube-ai button,.mytube-ai summary{color:var(--mt-accent)}
.mytube-bar:has(> .mytube-ai){grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1.5fr) 26px minmax(28px,.7fr)}
.mytube-bar > .mytube-ai:not(:empty){margin:0;padding:0;min-width:0;background:transparent}
.mytube-bar > .mytube-ai > button,.mytube-bar > .mytube-ai summary{box-sizing:border-box;display:grid;place-items:center;min-height:28px;width:100%;margin:0;padding:2px;border:0;border-radius:6px;cursor:pointer;color:var(--mt-fg);background:var(--mt-control);font:inherit}
.mytube-bar > .mytube-ai summary{list-style:none}
.mytube-bar > .mytube-ai summary:focus-visible{outline:2px solid var(--mt-accent);outline-offset:2px}
.mytube-bar > .mytube-ai:has(details[open]){grid-column:1/-1;background:var(--mt-surface);padding:4px 6px}
.mytube-bar:has(> .mytube-ai details[open]){grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1.5fr) 26px}
ytd-browse[page-subtype="home"] ytd-rich-item-renderer:has(> .mytube-ai, > .mytube-visual-info) > #content{height:auto!important}
.mytube-visual-info[data-review]{display:grid;gap:4px;padding:7px 9px;border-inline-start:2px solid var(--mt-line)}
.mytube-visual-info .rule{color:var(--mt-muted);font-size:11px}
.mytube-visual-info .actions{display:flex;align-items:center;flex-wrap:wrap;gap:2px 5px}
.mytube-visual-info .actions button{min-height:28px;margin:0;padding:3px 7px;border-radius:7px}
.mytube-visual-info .actions button:first-child{background:var(--mt-control);color:var(--mt-fg);font-weight:600}
.mytube-visual-info .actions button:hover{background:var(--mt-hover)}
.mytube-visual-info .actions button:disabled{color:var(--mt-muted);cursor:default}
.mytube-visual-info label{display:grid;gap:3px;color:var(--mt-fg);font:inherit}
.mytube-visual-info label[hidden]{display:none}
.mytube-visual-info input{box-sizing:border-box;min-width:0;width:100%;padding:5px 7px;border:1px solid var(--mt-line);border-radius:6px;background:var(--mt-surface);color:var(--mt-fg);font:inherit}
#mytube-feedback-notice{position:fixed;bottom:58px;left:16px;z-index:2147483001;display:flex;align-items:center;gap:12px;max-width:calc(100vw - 56px);padding:10px 14px;border-radius:10px;background:#252525;color:white;font:13px/1.4 system-ui,sans-serif;box-shadow:0 2px 9px #0006}
#mytube-feedback-notice button{font:inherit;font-weight:600;background:transparent;border:0;color:#9ed0ff;cursor:pointer}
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
#mytube-review-tools{position:fixed;left:16px;bottom:16px;z-index:2147483000;display:flex;align-items:center;gap:2px;max-width:calc(100vw - 32px);padding:3px;background:#242424;color:#fff;border:1px solid #696969;border-radius:20px;box-shadow:0 2px 8px #0005}
#mytube-review-tools button{all:unset;box-sizing:border-box;cursor:pointer;border-radius:16px;padding:5px 10px;background:#242424;color:#fafafa;font:600 12px/1.4 system-ui,Segoe UI,sans-serif}
#mytube-review-tools button:hover{background:#454545;color:white}
#mytube-review-tools button:focus-visible{outline:2px solid #a7d7ff;outline-offset:1px}
#mytube-review-tools button[hidden]{display:none}
#mytube-review-tools #mytube-chip.on{background:#51452a;color:#ffe4a1}
html:has(:fullscreen) :is(#mytube-review-tools,#mytube-feedback-notice),html:fullscreen :is(#mytube-review-tools,#mytube-feedback-notice){display:none!important}
`;

  let S = null;              // settings.recs
  let history = [];
  let profile = { channels: {}, byName: {}, terms: {}, count: 0 };
  let chIndex = { byKey: {}, byName: {} };
  let avoidIndex = [];
  let observer = null;
  let timer = 0;
  let profileTimer = 0;
  let gen = 0;
  const cache = new WeakMap();
  const reCache = new Map();
  let stats = { scored: 0, hidden: 0, dimmed: 0 };
  let historyLoaded = false;
  let hasHiddenReview = false;
  const recordedHides = new WeakMap();
  let historyReady = false;
  let storageDeadline = 0;
  let storageTimedOut = false;
  let screeningFailed = false;
  let metadataTimer = 0;
  const waitingForMetadata = new WeakMap();
  let aiHistory = '';
  let recommendationsOn = false;
  let feedWasActive = false;
  let assessmentCards = [];
  const aiResults = new Map();
  let visualRules = [];
  let visualExemptions = new Map();
  let visualExemptionKey = '';
  let visualScope = '';
  let visualProfile = '';
  let visualHits = null;
  let rememberedMatches = new Map();
  let visualGeneration = 0;
  let visualPending = false;
  let visualPause = null;
  const visualResults = new Map();
  const visualWait = new WeakMap();
  const visualPeeks = new WeakMap();
  const aiScores = { watch: 40, later: -10, skip: -60 };
  const aiLabels = { watch: 'Watch now', later: 'Later', skip: 'Skip' };
  const aiSources = { captions: 'from captions', description: 'from the description', card: 'from the feed card' };
  let aiPeriod = '';
  let aiConfig = '';
  let aiRequests = 0;
  let aiPending = 0;
  let aiPause = null;
  let aiRetryTimer = 0;
  let aiTimer = 0;
  let watchAiChoice = null;
  let watchNavigating = false;
  const previousWatchText = new WeakMap();
  const watchHeading = 'ytd-watch-metadata h1, #title h1.ytd-watch-metadata';
  const transcriptPanel = 'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"]';
  const transcriptLine = 'ytd-transcript-segment-renderer .segment-text, transcript-segment-view-model [class*="egmentText"]';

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

  // Keep whole, adjacent words for names. The general keyword model stems
  // longer words and drops short ones, so it cannot distinguish many titles.
  const topicFillers = new Set(('the and for but not you was his her our they clip clips moment moments shorts edit edits episode season ' +
    'funny official highlights reaction compilation the best watch today says said ' +
    'как или для без что вот клип клипы момент моменты эдит серия сезон смешной подборка').split(' '));
  function namedTopics(title) {
    const result = new Map();
    const expanded = String(title || '').slice(0, 240).normalize('NFC')
      .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2');
    for (const section of expanded.split(/[^\p{L}\p{M}\p{N}\s_-]+/u)) {
      let previous = '';
      for (const word of section.trim().split(/[\s_-]+/u)) {
        const key = word.toLowerCase();
        if (key.length < 3 || key.length > 40 || !/\p{L}/u.test(key) || STOP.has(key) || topicFillers.has(key)) {
          previous = '';
          continue;
        }
        if (key.length >= 6 && !result.has(key)) result.set(key, word);
        if (previous && previous.length + word.length >= 7) result.set(previous.toLowerCase() + key, previous + ' ' + word);
        previous = word;
      }
    }
    return result;
  }

  function topicEvidence(index, title, signal, weight) {
    for (const [key, label] of namedTopics(title)) {
      let entry = index.get(key);
      if (!entry) {
        entry = {label, skip:0, dislike:0, like:0};
        index.set(key, entry);
      } else if (label.includes(' ') && !entry.label.includes(' ')) entry.label = label;
      entry[signal] += weight;
    }
  }

  function namedTopicMatch(index, title, suggest = false) {
    if (!index?.size) return '';
    let best = '', bestScore = 0;
    for (const [key, label] of namedTopics(title)) {
      const e = index.get(key);
      if (!e) continue;
      const pair = e.label.includes(' ') || label.includes(' ');
      // Skips can prompt a suggestion. Only an explicit topic dislike trains
      // an automatic hide. A single word needs two independent dislikes.
      const strength = suggest ? e.skip + e.dislike - e.like : e.dislike - e.like;
      if (strength < (suggest || !pair ? 1.5 : 0.75)) continue;
      const score = strength + (pair ? 1 : 0) + Math.min(key.length, 20) / 100;
      if (score > bestScore) { bestScore = score; best = pair && label.includes(' ') ? label : e.label; }
    }
    return best;
  }

  // Match a named phrase or two content words from the same example. A time
  // badge, a channel name or two words from unrelated skips cannot form a pair.
  const skipFillers = new Set([...topicFillers, ...('tutorial guide analysis review explained documentary podcast ' +
    'interview video channel compilation trailer short scene footage gameplay part minute minutes seconds live ' +
    'обзор разбор гайд туториал подкаст интервью документальный канал нарезка трейлер сериал сцена фрагмент').split(' ')]);
  function skipFeatures(card) {
    const features = new Map();
    const title = String(card.title || '').slice(0, 240).normalize('NFC');
    const hashtags = new Set(Array.from(title.matchAll(/#([\p{L}\p{M}\p{N}_]+)/gu), m => m[1].toLowerCase()));
    for (const [key,label] of namedTopics(title)) {
      if (label.toLowerCase().split(' ').some(word => skipFillers.has(word))) continue;
      const named = label.includes(' ') || hashtags.has(key);
      if (named || key.length >= 7) features.set('name:' + key, {label, weight:named ? 1 : 0.35});
    }
    const words = [...new Set(title.toLowerCase().split(/[^\p{L}\p{N}]+/u)
      .filter(word => word.length >= 4 && /\p{L}/u.test(word) && !STOP.has(word) && !skipFillers.has(word)))].slice(0, 8);
    for (let i = 0; i < words.length; i++) {
      for (let j = i + 1; j < words.length; j++) {
        const pair = [words[i], words[j]].sort();
        features.set('words:' + pair.join(' '), {label:pair.join(' + '), weight:0.8});
      }
    }
    const fragment = mytubeShortFormat(card);
    if (fragment) {
      const labels = {gameplay:'gameplay clips', excerpt:'short excerpts', edit:'short edits'};
      features.set('format:' + fragment, {label:labels[fragment], weight:0.25});
    }
    return features;
  }

  function addSkipExample(index, video, strength, ageWeight) {
    for (const [key, feature] of skipFeatures(video)) {
      let entry = index.get(key);
      if (!entry) {
        entry = {label:feature.label, weight:0, balance:0, count:0, exampleWeight:0};
        index.set(key, entry);
      }
      if (feature.weight > entry.weight) { entry.weight = feature.weight; entry.label = feature.label; }
      entry.balance += strength * ageWeight;
      entry.count += ageWeight;
      if (strength * ageWeight >= entry.exampleWeight) {
        entry.exampleWeight = strength * ageWeight;
        entry.videoId = video.id;
      }
    }
  }

  function similarSkip(index, card) {
    if (!index?.size) return null;
    let best = null;
    for (const [key, feature] of skipFeatures(card)) {
      const entry = index.get(key);
      if (!entry || entry.balance <= 0) continue;
      const weight = Math.max(entry.weight, feature.weight);
      // One shared long word or just the same type of excerpt needs support
      // from more than one skipped video, even for an emphatic rating.
      if (weight < 0.5 && entry.count < 1.5) continue;
      const penalty = Math.min(weight < 0.5 ? 12 : 60, Math.round(8 * weight * entry.balance));
      if (!penalty || best && penalty <= best.penalty) continue;
      best = {penalty, label:entry.weight >= feature.weight ? entry.label : feature.label, videoId:entry.videoId};
    }
    return best;
  }

  // Multi-word names are often printed as a single hashtag or with hyphens.
  // Explicit rules still use literal whole-word boundaries, including C++.
  function topicSpelling(phrase) {
    const name = phrase.replace(/^#/u, '').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').trim();
    const parts = name.toLowerCase().split(/[\s_-]+/u);
    if (parts.length < 2 || parts.some(p => !/^[\p{L}\p{M}\p{N}]+$/u.test(p))) return null;
    return new RegExp('(?<![\\p{L}\\p{M}\\p{N}_])' + parts.join('[\\s_-]*') + '(?![\\p{L}\\p{M}\\p{N}_])', 'u');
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
  function tagsOf(h) {
    return mytubeWatchTags(h);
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
    const decisions = {};
    const votes = {};
    const whys = {};
    const voteScores = {};
    const tagScores = {};
    const tagsById = {};
    const skipWeights = {};
    const hiddenFormats = {};
    const hiddenTitles = {};
    const topicDislikes = new Map();
    const topicLikes = new Map();
    const namedEvidence = new Map();
    const skipped = new Map(), positiveMatches = [];
    let positiveExamples = 0;
    for (const h of hist) {
      if (!h || !h.id) continue;
      const ageDays = Math.max(0, (now - (h.at || now)) / 86400000);
      const w = Math.pow(0.5, ageDays / HALF_LIFE_DAYS);
      const decision = mytubeCardDecision(h, now);
      const { vote, why } = decision;
      const feedbackAge = Math.max(0, now - (h.feedbackAt || h.at || now));
      const feedbackWeight = Math.pow(0.5, feedbackAge / (86400000 * HALF_LIFE_DAYS));
      if (vote === 'meh') {
        for (const id of new Set(why)) {
          if (MYTUBE_SCOPED_REASONS.has(id)) skipWeights[id] = (skipWeights[id] || 0) + feedbackWeight;
          if (id.startsWith('hide-title:')) {
            const rule = mytubeHiddenTitle(id.slice(11));
            if (rule) hiddenTitles[rule] = true;
          }
        }
        for (const id of mytubeHiddenFormats(why)) hiddenFormats[id] = true;
      }
      const wanted = vote === 'want' || vote === 'love';
      const hasWatch = Number.isFinite(h.watched) && h.watched > 0;
      const playback = !hasWatch ? null : h.duration > 0 ? Math.min(1, h.watched / h.duration) : h.watched >= 600 ? 1 : 0.5;
      let voteScore = wanted ? 2 : 0;
      let whyWordsPos = 0, whyWordsNeg = 0;
      let craftDislike = false;
      for (const wid of why) {
        const d = cdefs.find((x) => x.id === wid);
        if (!d) continue;
        const wt = Number(d.weight) || 0;
        voteScore += wt;
        if (d.words && wt > 0) whyWordsPos += wt;
        if (d.words && wt < 0) whyWordsNeg -= wt;
        if (!d.words && wt < 0 && vote === 'meh') craftDislike = true;
      }
      if (vote) {
        decisions[h.id] = decision;
        votes[h.id] = vote;
        whys[h.id] = why;
        voteScores[h.id] = voteScore;
      }
      let comp = wanted ? 1 : craftDislike ? 0 : playback;
      // A post-watch judgement takes priority over an expectation on the card.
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
      if (key && vote !== 'channel' && comp !== null) {
        const c = channels[key] || (channels[key] = { key, name: h.author || key, n: 0, w: 0, compW: 0, last: 0, tagW: 0, tagWsum: 0, tagN: 0, craftDislikes: 0 });
        c.n++;
        c.w += w;
        c.compW += comp * w;
        if (tagScore < 0 && !wordsNeg) c.craftDislikes += w;
        else if (!tg.length && craftDislike) c.craftDislikes += feedbackWeight;
        else if (tagScore > 0 || wanted) c.craftDislikes -= w;
        if (tg.length) { c.tagW += tagScore * w; c.tagWsum += w; c.tagN++; }
        if (h.at > c.last) c.last = h.at;
        if (h.author) { c.name = h.author; byName[h.author.toLowerCase()] = key; }
      }
      let topic = 0;
      if (tagScore < 0) {
        if (wordsNeg) topic = -(1 + Math.min(-tagScore, 3));
      } else if (tagScore > 0 && wordsPos) {
        topic = 1 + Math.min(tagScore, 3);
      } else if (!tg.length && vote === 'meh' && whyWordsNeg > 0) {
        topic = -(1 + Math.min(whyWordsNeg, 2));
      } else if (!tg.length && wanted) {
        topic = 2 + Math.min(whyWordsPos, 1);
      } else if (playback >= 0.5) {
        topic = 1;
      } else if (hasWatch && !h.vote && playback < 0.15 && h.watched < 90 && h.duration >= 180) {
        topic = -1;
      } else if (!hasWatch && h.openedAt > 0 && !h.vote && !tg.length) {
        // One signal per distinct opened video. Multiple related opens are
        // needed to pass the keyword threshold, even before time decay.
        topic = 0.4;
      }
      if (topic) {
        const bucket = topic > 0 ? terms : regretRaw;
        const explicitDislike = topic < 0 && (tagScore < 0 && wordsNeg || !tg.length && vote === 'meh' && whyWordsNeg > 0);
        if (explicitDislike) topicEvidence(namedEvidence, h.title, 'dislike', feedbackWeight);
        if (topic > 0 && (wanted || wordsPos)) topicEvidence(namedEvidence, h.title, 'like', w);
        if (topic >= 1) positiveExamples++;
        for (const t of tokens(h.title)) {
          bucket[t] = (bucket[t] || 0) + Math.abs(topic) * w;
          // A topic match needs two words from the same explicitly declined
          // title. Combining unrelated dislikes would hide unrelated videos.
          const index = explicitDislike ? topicDislikes : topic >= 1 ? topicLikes : null;
          if (index) {
            if (!index.has(t)) index.set(t, []);
            index.get(t).push(h.id);
          }
          if (!examples[t]) examples[t] = String(h.title).toLowerCase().split(/[^\p{L}\p{N}]+/u).find(x => x.startsWith(t)) || t;
        }
      }
      if (vote === 'hide') topicEvidence(namedEvidence, h.title, 'skip', feedbackWeight);
      const less = vote === 'meh' && why.includes(MYTUBE_LESS_SIMILAR);
      if (!tagScore && (vote === 'hide' || less)) {
        addSkipExample(skipped, h, less ? 3 : 1, feedbackWeight);
      } else if (topic > 0 && (wanted || tagScore > 0 || !h.vote)) {
        positiveMatches.push({video:h, weight:topic * w});
      }
    }
    if (skipped.size) for (const {video,weight} of positiveMatches) {
      for (const key of skipFeatures(video).keys()) {
        const match = skipped.get(key);
        if (match) match.balance -= weight;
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
    const titleMatchers = Object.keys(hiddenTitles).map(rule => {
      const phrase = rule.slice(11);
      return { phrase, pattern: mytubeTitleMatcher(phrase), spelling:topicSpelling(phrase) };
    });
    return { channels, byName, terms: keep, regret, decisions, votes, whys, voteScores, tagScores, tagsById,
      skipWeights, skipped, hiddenFormats, hiddenTitles, titleMatchers, topicDislikes, topicLikes, namedEvidence, positiveExamples, count: hist.length };
  }

  function aiHistorySignature() {
    const recent = mytubeRecentPreferences(history, S);
    return JSON.stringify([recent.likedExamples, recent.dislikedExamples, recent.skipPreferences, Math.floor((recent.typicalMinutes || 0) / 10)]);
  }

  // The service worker derives its examples from persisted history. Invalidate once it can see the same labels.
  function updateAiHistory() {
    if (recommendationsOn && S.ai?.enabled && S.learn?.enabled) {
      const signature = aiHistorySignature();
      if (signature !== aiHistory) {
        aiHistory = signature;
        aiResults.clear();
        aiRequests = 0;
      }
    }
  }

  function rebuildProfile() {
    profile = buildProfile(history);
    gen++;
    clearTimeout(snoozeTimer);
    let next = Infinity;
    for (const decision of Object.values(profile.decisions || {})) {
      if (decision.hide && decision.until > 0) next = Math.min(next, decision.until);
    }
    if (Number.isFinite(next)) snoozeTimer = setTimeout(() => {
      rebuildProfile();
      if (recommendationsOn) schedule(0);
    }, Math.min(2147483647, Math.max(1, next - Date.now())));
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

  function indexSettings() {
    avoidIndex = (S?.avoid || []).filter(Boolean).map(label => ({
      label, literal:mytubeNormalizedTitle(label), spelling:topicSpelling(label),
    }));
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

  function feedActive() {
    return !watchNavigating && !document.fullscreenElement && mytubeFeedRoute(location.pathname) &&
      (!S || (recommendationsOn && !!S.pages[pageType()]));
  }

  function feedSurface(card, page) {
    if (!card.isConnected || card.closest(NON_FEED) || card.parentElement?.closest(CARD_SEL)) return false;
    if (card.closest('ytd-search')) return page === 'search';
    const browse = card.closest('ytd-browse');
    if (!browse) return true;
    if (page === 'search') return false;
    const subtype = browse.getAttribute('page-subtype');
    return (subtype !== 'home' || page === 'home') && (subtype !== 'subscriptions' || page === 'subs');
  }

  const visibilityOptions = { opacityProperty:true, visibilityProperty:true };

  function cardBox(card) {
    if (getComputedStyle(card).display !== 'contents') return card;
    return card.querySelector('a#thumbnail, a[href*="/watch?"], a[href^="/shorts/"]') || card;
  }

  // Read the underlying layout in one batch, including cards already hidden by
  // our own score. Restore the screen before returning to the browser. The read
  // keeps these cards out of the feed's flow and does not interrupt an AI fade.
  function availableFeedCards(cards, page, readImages = visualRules.length > 0) {
    const root = document.documentElement;
    root.setAttribute('data-mytube-read-layout', '');
    try {
      const available = new Map();
      for (const card of cards) {
        if (!feedSurface(card, page)) continue;
        const box = card.hasAttribute('data-mytube-ai-exit') ? card.parentElement : card;
        if (cardBox(box).checkVisibility(visibilityOptions)) {
          available.set(card, readImages ? displayedThumbnail(card, videoIdOf(card).id) : '');
        }
      }
      return available;
    } finally { root.removeAttribute('data-mytube-read-layout'); }
  }

  function viewportDistance(card) {
    const rect = cardBox(card).getBoundingClientRect();
    const root = document.documentElement;
    if (!rect.width || !rect.height || rect.right <= 0 || rect.left >= root.clientWidth) return Infinity;
    return Math.max(0, -rect.bottom, rect.top - root.clientHeight);
  }

  // The worker rechecks a queued request immediately before using the model.
  function canAssessCard(id, thumbnail) {
    if (!recommendationsOn || !feedActive() || document.hidden) return false;
    MYTUBE_WHOLE_ROWS.refresh();
    return assessmentCards.some(entry => {
      const { card, state } = entry;
      if (entry.id !== id || MYTUBE_WHOLE_ROWS.outsideViewport(card) || !feedSurface(card, pageType()) || videoIdOf(card).id !== id) return false;
      if (thumbnail && (!entry.visual || !S.ai?.visualEnabled || revealed ||
          MYTUBE_REPLAY_CARDS.thumbnailKey(card, id) === '' || availableFeedCards([card], pageType()).get(card) !== thumbnail)) return false;
      if (!thumbnail && (!entry.text || !S.ai?.enabled)) return false;
      if (state === 'hide' && !revealed) {
        return !thumbnail && entry.discovery && stats.hidden === stats.scored && availableFeedCards([card], pageType()).has(card);
      }
      return cardBox(card).checkVisibility(visibilityOptions) && viewportDistance(card) < document.documentElement.clientHeight / 2;
    });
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

    const titleEl = card.querySelector('a#video-title, h3 a, a[href*="/watch?v="][title], a[href^="/shorts/"][title]')
      || card.querySelector('#video-title, .yt-lockup-metadata-view-model__title, .yt-lockup-metadata-view-model-wiz__title, h3');
    let title = ((titleEl && (titleEl.getAttribute('title') || titleEl.textContent)) || '').replace(/\s+/g, ' ').trim();
    if (!title) {
      // Unknown layout: the longest text among the watch links is the title.
      for (const a of card.querySelectorAll('a[href*="/watch?v="], a[href^="/shorts/"]')) {
        const txt = (a.textContent || '').replace(/\s+/g, ' ').trim();
        if (txt.length > title.length && !/^\d+:\d{2}$/.test(txt)) title = txt;
      }
    }
    if (!title && short) title = card.querySelector('a[href^="/shorts/"][aria-label]')?.getAttribute('aria-label')?.trim() || '';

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
    if (/в эфире|watching now|streamed live|(?:^|[•·])\s*live\s*(?:$|[•·])|\d[\d\s.,]*\s*(?:тыс\.?|млн)?\s*зрител/i.test(meta)) live = true;
    if (/запланирован|scheduled|upcoming|премьера(?!\s+(состоялась|прошла))|premiere(?!d)/i.test(meta)) upcoming = true;

    const letters = title.match(/\p{L}/gu) || [];
    const upper = title.match(/\p{Lu}/gu) || [];
    return {
      id, title, channelName, channelKey, duration, live, upcoming, short,
      subscribed: !!card.querySelector('ytd-subscribe-button-renderer[subscribed]'),
      thumbnail: visualRules.length ? displayedThumbnail(card, id) : '',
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
  // Two words supported by the same example are stronger evidence than
  // unrelated words accumulated from an entire watch history.
  function sharedTopic(terms, vocabulary, index) {
    if (!index) return '';
    const first = new Map();
    for (const t of terms) {
      const word = vocabulary?.[t]?.word;
      if (!word) continue;
      for (const id of index.get(t) || []) {
        if (first.has(id)) return first.get(id) + ' + ' + word;
        first.set(id, word);
      }
    }
    return '';
  }

  function shortClipReason(c) {
    const format = mytubeShortFormat(c);
    if (format === 'gameplay') return 'Short gameplay clip from an unfamiliar channel';
    if (format === 'excerpt') return 'Short excerpt from an unfamiliar channel';
    if (format === 'edit' && Number.isFinite(c.views) && c.views >= 0 && c.views <= 1000) {
      return 'Short edit from an unfamiliar channel · ' + c.views + ' views';
    }
    return '';
  }

  function score(c, page) {
    const prof = channelProfile(c.channelKey, c.channelName);
    let hits = 0;
    let regretHits = 0;
    const focused = page === 'home' && S.filterMode === 'focused';
    const words = tokens(c.title);
    for (const t of words) {
      if (profile.terms[t]) hits++;
      if (profile.regret?.[t]) regretHits++;
    }
    const lower = c.title.toLowerCase();
    const normalized = mytubeNormalizedTitle(c.title);
    const avoided = avoidIndex.filter(item => item.spelling ? item.spelling.test(normalized) : normalized.includes(item.literal));
    const countList = (list) => (list || []).reduce((n, w) => (w && lower.includes(String(w).toLowerCase()) ? n + 1 : n), 0);
    const ctx = {
      page,
      interestHits: countList(S.interests),
      avoidHits: avoided.length,
      baitHits: countList(S.baitWords),
      regretHits,
      viewsPerDay: c.views === null || c.ageDays === null ? null : Math.round(c.views / Math.max(c.ageDays, 0.1)),
      vote: (profile.votes && profile.votes[c.id]) || 'none',
      voteScore: profile.voteScores && c.id in profile.voteScores ? profile.voteScores[c.id] : null,
      voteWhy: ((profile.whys && profile.whys[c.id]) || []).filter(id => !id.startsWith('note:') && !id.startsWith('hide-title:')).join(' '),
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
    const wanted = ctx.vote === 'want' || ctx.vote === 'love';
    const similar = !wanted && S.learn?.enabled && !profile.decisions?.[c.id]?.hide ? similarSkip(profile.skipped, c) : null;
    ctx.skipSimilarityPenalty = similar?.penalty || 0;
    if (similar) {
      ctx.similarSkipId = similar.videoId;
      ctx.skipReason = 'Similar to skipped videos · ' + similar.label;
      total -= similar.penalty;
      why.push(ctx.skipReason + ': -' + similar.penalty);
    }
    const boost = channelBoost(c.channelKey, c.channelName);
    if (!wanted && boost?.boost <= -500) ctx.blockedChannel = boost.name || c.channelName || c.channelKey;
    if (!wanted && focused && S.reduceClips && (c.channelKey || c.channelName) && !prof?.n &&
        !c.subscribed && !ctx.interestHits && !(boost?.boost > 0)) ctx.focusReason = shortClipReason(c);
    if (!wanted && focused && S.learn?.enabled && !ctx.focusReason) {
      const similar = sharedTopic(words, profile.regret, profile.topicDislikes) || namedTopicMatch(profile.namedEvidence, c.title);
      if (similar) ctx.focusReason = 'Disliked topic · ' + similar;
      else if (prof?.craftDislikes >= 1.5 && prof.completion < 0.5 && !(boost?.boost > 0)) {
        ctx.focusReason = 'Repeated negative channel feedback · ' + prof.name;
      }
    }
    if (!wanted && profile.titleMatchers?.length) {
      const match = profile.titleMatchers.find(rule => rule.pattern.test(normalized) || rule.spelling?.test(normalized));
      if (match) {
        ctx.hiddenTitle = match.phrase;
        why.push('Hidden title phrase · ' + match.phrase);
      }
    }
    if (!wanted && profile.skipWeights &&
        (Object.keys(profile.hiddenFormats).length || (S.learn?.enabled && Object.keys(profile.skipWeights).length))) {
      const matches = mytubeDetectedSkipReasons(c, S.baitWords);
      const hidden = matches.find(id => profile.hiddenFormats[id]);
      if (hidden) {
        ctx.hiddenFormat = MYTUBE_SCOPED_REASONS.get(hidden);
        why.push('Hidden format · ' + ctx.hiddenFormat);
      }
      if (S.learn?.enabled) {
        for (const id of matches) {
          // A single preference tends to dim a matching card. Repeated choices
          // strengthen that signal, while older choices gradually lose weight.
          const penalty = Math.min(45, Math.round(20 * (profile.skipWeights[id] || 0)));
          if (penalty) { total -= penalty; why.push(`Fewer ${MYTUBE_SCOPED_REASONS.get(id).toLowerCase()}: -${penalty}`); }
          if (focused && !ctx.focusReason && profile.skipWeights[id] >= 1.5) {
            ctx.focusReason = 'Repeated “show fewer” feedback · ' + MYTUBE_SCOPED_REASONS.get(id);
          }
        }
      }
    }
    if (boost && boost.boost) {
      total += boost.boost;
      why.push(`channel: ${boost.boost > 0 ? '+' : ''}${boost.boost}`);
    }
    for (const r of S.rules || []) {
      if (!r.enabled) continue;
      if (!(r.when || []).every((w) => cmp(ctx[w.key], w.op, w.value))) continue;
      const n = Number(r.score) || 0;
      if (focused && !wanted && avoided.length && r.name === 'On my avoid list' && n === -100 &&
          r.when?.length === 1 && r.when[0].key === 'avoidHits' && r.when[0].op === '>=' && Number(r.when[0].value) === 1) {
        ctx.focusReason = 'On your avoid list · ' + avoided[0].label;
      }
      total += n;
      why.push(`${r.name || '(unnamed)'}: ${n > 0 ? '+' : ''}${n}`);
      // Only discount the stock keyword bonuses for discovery. Positive
      // custom rules, manual boosts and AI results keep their full value.
      if (focused && n === 10 && ((r.name === 'Looks like what I watch (title keywords)' && r.when.length === 1) ||
          (r.name === 'New channel on my topics' && r.when.length === 2 &&
            r.when.some(w => w.key === 'channelWatched' && w.op === '=' && Number(w.value) === 0))) &&
          r.when.some(w => w.key === 'keywordHits' && w.op === '>=' && Number(w.value) === 2)) {
        ctx.keywordBonus = (ctx.keywordBonus || 0) + n;
      }
    }
    if (ctx.keywordBonus && sharedTopic(words, profile.terms, profile.topicLikes)) ctx.keywordBonus = 0;
    return { total, why, ctx };
  }

  function clearCard(card) {
    card.removeAttribute('data-mytube-visual-wait');
    card.removeAttribute('data-mytube-ai-exit');
    if (card.hasAttribute('data-mytube-rec')) card.removeAttribute('data-mytube-rec');
    if (card.hasAttribute('data-mytube-score')) card.removeAttribute('data-mytube-score');
    if (card.hasAttribute('data-mytube-explore')) card.removeAttribute('data-mytube-explore');
    if (card.style.order) card.style.order = '';
    for (const b of card.querySelectorAll(':scope > .mytube-score, :scope > .mytube-ai, :scope > .mytube-visual-info, .mytube-bar, .mytube-why')) b.remove();
  }

  // 👍 / 👎 on the card: ±20 to the channel boost, saved to settings (content.js re-applies).
  let revealed = false;   // "show hidden" pressed on this page
  const log = (type, data) => { if (typeof MYTUBE_LOG !== 'undefined') MYTUBE_LOG.event(type, data); };
  let navId = 0;
  const seen = new Set();   // impressions already logged on this page visit
  let snoozeTimer = 0;
  let noticeTimer = 0;
  let skipPicker = null;
  let feedbackPanelId = 0;

  const CARD_CHOICES = [
    ['later', 'Later', 'Hide this video for one day.'],
    ['seen', 'Already watched', 'Mark as seen and hide this video.'],
    ['repeat', 'Seen too often', 'Hide this video for a week.'],
  ];
  const SNOOZE_MS = { later: 86400000, repeat: 7 * 86400000 };
  const VOTE_NOTICE = {
    seen: 'Marked as watched', later: 'Hidden for a day',
    repeat: 'Hidden for a week', hide: 'Skipped', meh: 'Video hidden and preferences saved',
    want: 'Marked as wanted', love: 'Showing more from this channel', channel: 'Channel blocked',
  };

  function notifyFeedback(text, undo, topicAction) {
    clearTimeout(noticeTimer);
    document.getElementById('mytube-feedback-notice')?.remove();
    const notice = document.createElement('div');
    notice.id = 'mytube-feedback-notice';
    notice.setAttribute('role', 'status');
    notice.textContent = text;
    function action(label, run) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.addEventListener('click', event => {
        if (!event.isTrusted) return;
        notice.remove();
        run();
      });
      notice.appendChild(button);
    }
    if (topicAction) action('Hide topic “' + topicAction.label + '”', topicAction.run);
    if (undo) action('Undo', undo);
    document.documentElement.appendChild(notice);
    noticeTimer = setTimeout(() => notice.remove(), 10000);
  }

  // Card decisions have a clock separate from watch progress. Undo restores the
  // previous decision, including the original expiry of a temporary dismissal.
  async function setCardDecision(c, kind, reasons, page, until = 0, {expectedAt, undo, restoredThumbnail} = {}) {
    let e = history.find(h => h.id === c.id);
    if (expectedAt !== undefined && e?.feedbackAt !== expectedAt) {
      notifyFeedback('Feedback has already changed.');
      return;
    }
    if (!e) {
      e = { id: c.id, title: '', author: '', key: '', duration: 0, watched: 0, at: 0 };
      history.push(e);
    }
    const before = mytubeCardDecision(e);
    const old = { vote: e.vote, why: e.why, snoozeUntil: e.snoozeUntil, feedbackAt: e.feedbackAt, at: e.at,
      visualThumbnail: e.visualThumbnail };
    const now = Date.now();
    const stamp = Math.max(now, (Number(e.feedbackAt) || 0) + 1);
    e.feedbackAt = stamp;
    e.at = Math.max(e.at || 0, now);
    if (kind) e.vote = kind; else delete e.vote;
    if (reasons.length) e.why = [...reasons]; else delete e.why;
    const visual = reasons.find(id => id.startsWith('visual:'));
    const reference = undo ? restoredThumbnail :
      visual && old.why?.includes(visual) && old.visualThumbnail ? old.visualThumbnail : c.thumbnail;
    if (visual && reference) e.visualThumbnail = reference; else delete e.visualThumbnail;
    if (until) e.snoozeUntil = until; else delete e.snoozeUntil;
    if (!e.title) e.title = c.title;
    if (!e.author) e.author = c.channelName;
    if (!e.key) e.key = c.channelKey;
    if (c.duration && !e.duration) e.duration = c.duration;
    rebuildProfile();
    schedule(0);
    try {
      const saved = await saveCardFeedback(e, expectedAt);
      if (saved.boostDelta) log('feedback', { channelKey: saved.channelKey, channelName: saved.channelName,
        delta: saved.boostDelta, videoId: c.id, source: 'card' });
    } catch {
      const current = history.find(h => h.id === c.id);
      if (current?.feedbackAt === stamp) {
        for (const [key, value] of Object.entries(old)) {
          if (value === undefined) delete current[key]; else current[key] = value;
        }
        rebuildProfile();
        schedule(0);
      }
      notifyFeedback('Could not save feedback. Try again.');
      return;
    }
    log('vote', { videoId: c.id, vote: kind || 'none', why: reasons, feedbackAt: stamp, snoozeUntil: until || undefined,
      title: c.title, channelKey: c.channelKey, channelName: c.channelName, page });
    if (history.find(h => h.id === c.id)?.feedbackAt !== stamp) return;
    if (undo) { notifyFeedback('Feedback undone'); return; }
    const label = kind === 'hide' && S.learn?.enabled ? namedTopicMatch(profile.namedEvidence, c.title, true) : '';
    const topicAction = label ? {label, run:() => setCardDecision(c, 'meh', [mytubeHiddenTitle(label)], page, 0, {expectedAt:stamp})} : null;
    const notice = kind === 'meh' && reasons.includes(MYTUBE_LESS_SIMILAR)
      ? 'Marked “Less like this”' : VOTE_NOTICE[kind] || 'Feedback cleared';
    notifyFeedback(notice, () => {
      setCardDecision(c, before.vote, before.why, page, before.until, {expectedAt:stamp, undo:true, restoredThumbnail:old.visualThumbnail});
    }, topicAction);
  }

  // The thumbnail block of a card in any layout: known containers first, then the watch link that holds the image.
  function findThumb(card) {
    const known = card.querySelector('ytd-thumbnail, .yt-lockup-view-model__content-image, .yt-lockup-view-model-wiz__content-image, a#thumbnail');
    if (known) {
      // Some Search thumbnails sit inside a watch link. Keep feedback buttons
      // outside that link so middle-click and keyboard input stay on the feed.
      const link = known.closest('a[href]');
      return link && card.contains(link) ? link : known;
    }
    const img = card.querySelector('img, yt-thumbnail-view-model, yt-image');
    if (!img) return null;
    const a = img.closest('a[href*="/watch?v="], a[href^="/shorts/"]');
    if (!a) return null;
    // climb while the parent holds nothing but this link (wrapper divs), to insert below the whole block
    let el = a;
    while (el.parentElement && el.parentElement !== card && el.parentElement.children.length === 1) el = el.parentElement;
    return el;
  }

  function displayedThumbnail(card, id) {
    const replay = MYTUBE_REPLAY_CARDS.thumbnailKey(card, id);
    if (replay) return replay;
    for (const image of card.querySelectorAll('img')) {
      const url = mytubeThumbnailUrl(image.currentSrc || image.getAttribute('src'), id);
      if (url && image.checkVisibility(visibilityOptions)) return url;
    }
    return '';
  }

  function liveThumbnail(card) {
    if (card.querySelector('img[data-mytube-replay-await]')) return '';
    return availableFeedCards([card], pageType(), true).get(card) || '';
  }

  const BAR = [
    ['want', 'Want', 'Want to watch'],
    ['skip', 'Skip', 'Hide this video. A light signal for similar recommendations.'],
    ['less', 'Less like this', 'Hide this video. A stronger signal for similar recommendations.'],
    ['more', '⋯', 'More feedback options'],
  ];

  function liveCard(card) {
    const c = cache.get(card)?.c;
    return recommendationsOn && S.feedback && historyReady && c && c.id === videoIdOf(card).id ? c : null;
  }

  function ensureBar(card, c, page) {
    let bar = card.querySelector('.mytube-bar');
    if (!S.feedback) { for (const el of card.querySelectorAll('.mytube-bar, .mytube-why')) el.remove(); return; }
    if (!bar) {
      const thumb = findThumb(card);
      if (!thumb || !thumb.parentElement) return;
      bar = document.createElement('div');
      bar.className = 'mytube-bar';
      bar.setAttribute('role', 'group');
      bar.setAttribute('aria-label', 'Video preferences');
      for (const [kind, label, title] of BAR) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.vote = kind;
        button.textContent = label;
        button.title = title;
        if (kind === 'more') button.setAttribute('aria-label', title);
        button.addEventListener('click', event => {
          event.preventDefault();
          event.stopPropagation();
          const current = liveCard(card);
          if (!event.isTrusted || !current) return;
          if (kind === 'more') {
            skipPicker = skipPicker?.card === card && skipPicker.id === current.id ? null : { card, id: current.id };
            scan();
            if (skipPicker?.card === card) card.querySelector('.mytube-why [role=tab][aria-selected=true]')?.focus({ preventScroll: true });
            return;
          }
          skipPicker = null;
          if (kind === 'skip' || kind === 'less') {
            if (kind === 'less') setCardDecision(current, 'meh', [MYTUBE_LESS_SIMILAR], pageType());
            else setCardDecision(current, 'hide', [], pageType());
            return;
          }
          setCardDecision(current, profile.decisions?.[current.id]?.vote === 'want' ? '' : 'want', [], pageType());
        });
        bar.appendChild(button);
      }
      thumb.insertAdjacentElement('afterend', bar);
    }
    const decision = profile.decisions?.[c.id];
    const picking = skipPicker?.card === card && skipPicker.id === c.id;
    for (const button of bar.querySelectorAll(':scope > button[data-vote]')) {
      const kind = button.dataset.vote;
      button.disabled = !historyReady;
      const active = kind === 'more' ? picking : kind === 'less' ? decision?.why?.includes(MYTUBE_LESS_SIMILAR) :
        decision?.vote === (kind === 'skip' ? 'hide' : kind);
      button.classList.toggle('on', active);
      if (kind === 'more') button.setAttribute('aria-expanded', String(picking));
      else if (kind === 'want') button.setAttribute('aria-pressed', String(active));
    }
    ensureReasons(card, bar, c.id, decision, picking);
  }

  function ensureReasons(card, bar, id, decision, picking) {
    let row = bar.nextElementSibling;
    if (!row?.classList.contains('mytube-why')) row = null;
    if (!picking) { row?.remove(); return; }
    const tags = S.cardTags || [];
    const defs = tags.filter(t => t.weight <= 0 && !mytubeFixedSkipReason(t.id));
    const key = JSON.stringify([id, decision?.vote, decision?.why, tags, !!S.ai?.visualEnabled]);
    if (row?.dataset.key === key) return;
    row?.remove();
    row = document.createElement('div');
    row.className = 'mytube-why';
    row.dataset.key = key;
    bar.insertAdjacentElement('afterend', row);
    const picked = new Set(decision?.why || []);
    function button(parent, label, action) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        const current = liveCard(card);
        if (event.isTrusted && current?.id === id) action(current);
      });
      parent.appendChild(b);
      return b;
    }
    function choose(c, kind, reasons = []) {
      skipPicker = null;
      const until = SNOOZE_MS[kind] ? Date.now() + SNOOZE_MS[kind] : 0;
      if (reasons.some(id => id.startsWith('visual:'))) c = { ...c, thumbnail: liveThumbnail(card) };
      setCardDecision(c, kind, reasons, pageType(), until);
    }
    function closePicker() {
      skipPicker = null;
      bar.querySelector('[data-vote="more"]')?.focus({ preventScroll: true });
      scan();
    }
    function group(parent, name) {
      const field = document.createElement('fieldset');
      const legend = document.createElement('legend');
      legend.textContent = name;
      const choices = document.createElement('div');
      choices.className = 'choices';
      field.append(legend, choices);
      parent.appendChild(field);
      return choices;
    }
    row.dataset.picker = '';
    const previous = decision?.vote === 'meh' ? picked : new Set();
    const detected = mytubeDetectedSkipReasons(liveCard(card) || {}, S.baitWords);
    const tabs = document.createElement('div');
    tabs.className = 'tabs';
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Feedback category');
    const panels = document.createElement('div');
    row.append(tabs, panels);
    const categories = new Map();
    const panelId = 'mytube-feedback-' + ++feedbackPanelId;
    function selectTab(tab) {
      for (const [control, panel] of categories) {
        const selected = control === tab;
        control.setAttribute('aria-selected', String(selected));
        control.tabIndex = selected ? 0 : -1;
        panel.hidden = !selected;
      }
    }
    function category(label) {
      const tab = button(tabs, label, () => selectTab(tab));
      tab.id = panelId + '-' + label.toLowerCase();
      tab.setAttribute('role', 'tab');
      const panel = document.createElement('div');
      panel.id = tab.id + '-panel';
      tab.setAttribute('aria-controls', panel.id);
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tab.id);
      panels.appendChild(panel);
      categories.set(tab, panel);
      return panel;
    }
    const presentation = category('Image');
    const formatField = category('Format');
    const topic = category('Topic');
    const more = category('More');
    selectTab(tabs.firstElementChild);
    tabs.addEventListener('keydown', event => {
      const items = [...categories.keys()];
      const index = items.indexOf(event.target);
      if (index < 0 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
        (index + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length;
      selectTab(items[next]);
      items[next].focus();
    });
    function addReasons(parent, name, options) {
      if (!options.length) return;
      const choices = group(parent, name);
      for (const option of options) {
        const check = document.createElement('input');
        check.type = 'checkbox';
        check.dataset.why = option.id;
        check.checked = previous.has(option.id);
        const label = document.createElement('label');
        label.append(check, option.label);
        choices.appendChild(label);
      }
      return choices.parentElement;
    }
    const previousPhrase = [...previous].find(id => id.startsWith('hide-title:'));
    const lessSimilar = {id:MYTUBE_LESS_SIMILAR, label:'Show fewer similar videos'};
    addReasons(topic, 'Topic feedback', [lessSimilar, ...defs.filter(t => t.id === 'offtopic')]);
    const titleLabel = document.createElement('label');
    titleLabel.className = 'note';
    const phrase = document.createElement('input');
    phrase.type = 'text';
    phrase.maxLength = 80;
    phrase.dataset.hideTitle = '';
    phrase.placeholder = 'e.g. celebrity gossip';
    phrase.value = previousPhrase?.slice(11) || '';
    titleLabel.append('Always hide titles containing', phrase);
    const phraseHint = document.createElement('small');
    phraseHint.className = 'hint';
    phraseHint.textContent = 'Matches whole names, including joined hashtags and hyphenated spellings.';
    topic.append(titleLabel, phraseHint);
    const matchedFirst = options => [...options].sort((a, b) => Number(detected.includes(b.id)) - Number(detected.includes(a.id)));
    addReasons(formatField, 'Show these formats less often', matchedFirst(MYTUBE_SKIP_FORMATS));
    const strictLabel = document.createElement('label');
    strictLabel.className = 'strict';
    const strict = document.createElement('input');
    strict.type = 'checkbox';
    strict.dataset.hideFormats = '';
    strictLabel.append(strict, 'Always hide matching formats');
    strictLabel.title = 'Hide future cards when their title or YouTube labels identify a selected format.';
    const formatHint = document.createElement('small');
    formatHint.className = 'hint';
    formatHint.textContent = 'Matches use the title or YouTube labels.';
    formatField.append(strictLabel, formatHint);
    const savedVisual = [...previous].find(id => id.startsWith('visual:'));
    const visualLabel = document.createElement('label');
    visualLabel.className = 'note';
    const visual = document.createElement('input');
    visual.type = 'text';
    visual.maxLength = 160;
    visual.dataset.visualRule = '';
    visual.placeholder = 'e.g. Arrows pointing at injuries';
    visual.value = savedVisual?.slice(7) || '';
    visualLabel.append('Hide similar thumbnails', visual);
    const visualHint = document.createElement('small');
    visualHint.className = 'hint';
    visualHint.textContent = S.ai?.visualEnabled
      ? 'Saving sends feed thumbnails, your description and the example image when available to your selected ChatGPT account.'
      : 'Visual checks are off. Save the rule here and enable thumbnail filtering in MyTube settings.';
    presentation.append(visualLabel, visualHint);
    addReasons(presentation, 'Title and thumbnail feedback', matchedFirst(MYTUBE_SKIP_PRESENTATION));

    const remaining = defs.filter(t => t.id !== 'offtopic');
    const listed = new Set([lessSimilar, ...defs, ...MYTUBE_SKIP_FORMATS, ...MYTUBE_SKIP_PRESENTATION].map(t => t.id));
    const unavailable = [...previous].filter(id => !listed.has(id) && !id.startsWith('strict:') && !id.startsWith('note:') && !id.startsWith('hide-title:') && !id.startsWith('visual:'));
    const channel = group(more, 'Channel');
    for (const [kind, label] of [['love', 'More from channel'], ['channel', 'Block channel']]) {
      const active = decision?.vote === kind;
      const control = button(channel, label, c => choose(c, active ? '' : kind));
      control.dataset.choice = kind;
      control.setAttribute('aria-pressed', String(active));
      control.classList.toggle('on', active);
    }
    const positiveTags = tags.filter(t => t.weight > 0);
    if (decision?.vote === 'want' && positiveTags.length) {
      const positive = group(more, 'Why you want it');
      for (const t of positiveTags) {
        const active = picked.has(t.id);
        const control = button(positive, t.label, c => {
          if (active) picked.delete(t.id); else picked.add(t.id);
          choose(c, 'want', [...picked]);
        });
        control.dataset.why = t.id;
        control.classList.toggle('on', active);
        control.setAttribute('aria-pressed', String(active));
      }
    }
    addReasons(more, 'Similar titles', remaining.filter(t => t.words && t.weight < 0));
    addReasons(more, 'Channel feedback', remaining.filter(t => !t.words && t.weight < 0));
    addReasons(more, 'Just this video', remaining.filter(t => t.weight === 0));
    addReasons(more, 'Previously saved', unavailable.map(id => ({ id, label: id })));
    const noteLabel = document.createElement('label');
    noteLabel.className = 'note';
    const note = document.createElement('input');
    note.type = 'text';
    note.maxLength = 160;
    note.dataset.skipNote = '';
    note.placeholder = 'e.g. Avoid ending spoilers';
    note.value = [...previous].find(id => id.startsWith('note:'))?.slice(5) || '';
    noteLabel.append('Note for AI (optional)', note);
    more.appendChild(noteLabel);
    const actions = document.createElement('div');
    actions.className = 'actions';
    row.appendChild(actions);
    let strictOverride = null;
    const selectedReasons = () => Array.from(panels.querySelectorAll('input[data-why]:checked'), el => el.dataset.why);
    const hardFormat = id => strictOverride ?? previous.has('strict:' + id);
    function saveReasons(c) {
      const reasons = selectedReasons();
      for (const format of reasons.filter(id => id.startsWith('format:') && hardFormat(id))) reasons.push('strict:' + format);
      // Preserve the word boundary before lowercasing a name such as #StarTrek.
      const entered = phrase.value.trim();
      const hiddenTitle = mytubeHiddenTitle(topicSpelling(entered) ?
        entered.replace(/^#/u, '').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2') : entered);
      if (hiddenTitle) reasons.push(hiddenTitle);
      const visualRule = mytubeVisualRule(visual.value);
      if (visualRule) reasons.push(visualRule);
      const comment = mytubeSkipNote(note.value);
      if (comment) reasons.push(comment);
      if (reasons.length) choose(c, 'meh', reasons);
    }
    const apply = button(actions, 'Save and hide', saveReasons);
    apply.dataset.choice = 'meh';
    button(actions, 'Cancel', closePicker);
    const quick = document.createElement('div');
    quick.className = 'quick choices';
    row.appendChild(quick);
    for (const [kind, label, title] of CARD_CHOICES) {
      const control = button(quick, label, c => choose(c, kind));
      control.dataset.choice = kind;
      control.title = title;
    }
    if (decision?.vote) button(quick, 'Clear feedback', c => choose(c, '')).dataset.choice = 'clear';

    function updateDraft() {
      const reasons = selectedReasons();
      const formats = reasons.filter(id => id.startsWith('format:'));
      const hardCount = formats.filter(hardFormat).length;
      strictLabel.hidden = !formats.length;
      strict.indeterminate = hardCount > 0 && hardCount < formats.length;
      strict.checked = hardCount > 0 && hardCount === formats.length;
      formatHint.hidden = !hardCount;
      if (!formats.length) strictOverride = null;
      apply.disabled = !reasons.length && !mytubeHiddenTitle(phrase.value) && !mytubeVisualRule(visual.value) && !mytubeSkipNote(note.value);
    }
    panels.addEventListener('change', event => {
      if (event.target === strict) strictOverride = strict.checked;
      updateDraft();
    });
    note.addEventListener('input', updateDraft);
    phrase.addEventListener('input', updateDraft);
    visual.addEventListener('input', updateDraft);
    updateDraft();
    row.addEventListener('click', event => event.stopPropagation());
    row.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Enter' && event.target.matches('input[type=text]') && !event.isComposing && !apply.disabled) {
        event.preventDefault();
        const current = liveCard(card);
        if (event.isTrusted && current?.id === id) saveReasons(current);
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        closePicker();
      }
    });
    row.addEventListener('keyup', event => event.stopPropagation());
  }

  // Keep the discovery feed open until it has evidence it can recommend from.
  function gateReady(cfg, prof, page = 'home') {
    if (cfg.interests && cfg.interests.length) return true;
    if (Object.values(cfg.channels || {}).some((ch) => Number(ch.boost) > 0)) return true;
    if (cfg.filterMode === 'focused' && page === 'home' && cfg.learn?.enabled && prof?.positiveExamples >= 2 &&
        Object.keys(prof.terms || {}).length >= 2) return true;
    return Object.values((prof && prof.channels) || {}).filter((ch) => ch.affinity >= 60).length >= 2;
  }
  let gateOn = false;   // computed once per scan

  // Per-scan variety state, cards are visited in DOM order so decisions stay stable as the feed grows.
  function newMix() { return {shown:Object.create(null), seen:0, selected:0, explored:0}; }
  let mix = newMix();

  function aiInput(c, ctx) {
    const video = { id: c.id, title: c.title, channel: c.channelName, duration: c.duration };
    const signals = { page: ctx.page, views:c.views, interestHits: ctx.interestHits, avoidHits: ctx.avoidHits, baitHits: ctx.baitHits,
      ageDays: c.ageDays, live: c.live, upcoming: c.upcoming, short: c.short };
    if (S.learn?.enabled) {
      if (ctx.similarSkipId) signals.similarSkipId = ctx.similarSkipId;
      for (const field of ['channelAffinity', 'channelWatched', 'channelCompletion', 'channelTagAvg', 'channelTagged',
        'keywordHits', 'regretHits', 'skipSimilarityPenalty', 'vote', 'voteScore', 'voteWhy', 'tagScore', 'watchedPct']) signals[field] = ctx[field];
      // A small change to playback progress should not trigger another assessment of the same card.
      for (const field of ['channelAffinity', 'channelCompletion', 'watchedPct']) {
        if (Number.isFinite(signals[field])) signals[field] = Math.round(signals[field] / 10) * 10;
      }
    }
    const boost = channelBoost(c.channelKey, c.channelName);
    signals.channelBoost = boost ? boost.boost : 0;
    const personal = ctx.vote !== 'none' || (ctx.tagScore != null && ctx.tagScore !== 0) || signals.channelBoost <= -500;
    return { video, signals, personal, key: JSON.stringify([video, signals]) };
  }

  // Each new page and local hour has its own four automatic requests. The clock also wakes an idle feed.
  function refreshAiPeriod() {
    const now = new Date();
    const period = [location.pathname, location.search, now.toDateString(), now.getHours(), now.getTimezoneOffset()].join('|');
    if (period !== aiPeriod) {
      aiPeriod = period;
      aiRequests = 0;
      aiResults.clear();
      clearTimeout(aiTimer);
      const delay = ((59 - now.getMinutes()) * 60 + 60 - now.getSeconds()) * 1000 - now.getMilliseconds();
      aiTimer = setTimeout(() => schedule(0), delay + 20);
    }
  }

  function pauseAi(result) {
    clearTimeout(aiRetryTimer);
    aiPause = result;
    if (!result?.retryAt) return;
    const resume = () => {
      const remaining = result.retryAt - Date.now();
      if (remaining > 0) {
        aiRetryTimer = setTimeout(resume, Math.min(remaining, 2147483647));
        return;
      }
      if (aiPause !== result) return;
      aiPause = null;
      for (const [key, entry] of aiResults) {
        if (entry.retryAt && entry.retryAt <= Date.now()) aiResults.delete(key);
      }
      if (recommendationsOn && S.ai?.enabled) schedule(0);
    };
    resume();
  }

  function requestAi(input, manual) {
    if (!recommendationsOn || !S.ai?.enabled || !input.video.title || !historyReady) return;
    if (manual) refreshAiPeriod();
    const previous = aiResults.get(input.key);
    if (previous && (!manual || previous.pending || previous.ok)) return;
    if (!manual) {
      if (!feedActive() || document.hidden || aiPause || aiPending || aiRequests >= 4 || input.personal) return;
      aiRequests++;
    }
    const pending = { pending: true };
    aiResults.set(input.key, pending);
    aiPending++;
    const message = { type: 'mytube-ai-assess', video: input.video, signals: input.signals, manual };
    schedule(0);
    (async () => {
      let result;
      try {
        const answer = await chrome.runtime.sendMessage(message);
        if (answer?.ok && Object.hasOwn(aiLabels, answer.verdict) && Object.hasOwn(aiSources, answer.source) && typeof answer.reason === 'string' && answer.reason.trim()) {
          result = { ok: true, verdict: answer.verdict, source: answer.source, reason: answer.reason.trim() };
        } else {
          result = { error: String(answer?.error || 'Could not assess this video.'), code: answer?.code };
          if (['budget', 'limit', 'rate'].includes(result.code) && Number.isSafeInteger(answer.retryAt) && answer.retryAt > Date.now()) {
            result.retryAt = answer.retryAt;
          }
        }
      } catch (err) {
        result = { error: String(err?.message || 'Could not reach MyTube.') };
      } finally {
        aiPending--;
      }
      // A delayed answer from a previous page, settings selection or hour must never replace the current one.
      if (aiResults.get(input.key) === pending) {
        if (!manual && result.code === 'offscreen') {
          aiRequests = Math.max(0, aiRequests - 1);
          aiResults.delete(input.key);
          schedule();
          return;
        }
        aiResults.set(input.key, result);
        if (!result.ok && result.code !== 'disabled') {
          if (!manual && result.retryAt) aiRequests = Math.max(0, aiRequests - 1);
          pauseAi(result);
        } else if (result.ok && aiPause && !aiPause.retryAt) {
          pauseAi(null);
        }
      }
      if (recommendationsOn && S.ai?.enabled) schedule(0);
    })();
  }

  function assessNearViewport(candidates, allHidden) {
    if (document.hidden || aiPending || aiPause || aiRequests >= 4 || !candidates.length) return;
    const height = document.documentElement.clientHeight;
    let nearby, hidden;
    for (const { card, input, state, discovery } of candidates) {
      if (MYTUBE_WHOLE_ROWS.outsideViewport(card)) continue;
      if (state === 'hide' && !revealed) {
        if (allHidden && discovery && !hidden) hidden = input;
        continue;
      }
      const distance = viewportDistance(card);
      if (distance === 0) { requestAi(input, false); return; }
      if (!nearby && distance < height / 2) nearby = input;
    }
    if (nearby || hidden) requestAi(nearby || hidden, false);
  }

  function indexVisualHits() {
    const hits = new Map();
    if (visualHits?.profile === visualProfile && visualHits?.scope === visualScope && Array.isArray(visualHits.hits)) {
      for (const hit of visualHits.hits) {
        if (hit && hit.until > Date.now() && !visualExemptions.get(hit.id)?.has(hit.match) &&
            visualRules.some(rule => rule.text === hit.match)) hits.set(hit.thumbnail, hit);
      }
    }
    // Another tab can recheck changed artwork or invalidate a signed-in profile.
    for (const key of rememberedMatches.keys()) if (!hits.has(key)) visualResults.delete(key);
    for (const [key, hit] of hits) if (rememberedMatches.get(key)?.until !== hit.until) visualResults.delete(key);
    rememberedMatches = hits;
  }

  function updateVisualRules() {
    const rules = recommendationsOn && S.ai?.visualEnabled ? mytubeVisualRules(history) : [];
    const scope = JSON.stringify(rules);
    const profileName = recommendationsOn && S.ai?.visualEnabled ? S.ai.profile : '';
    const exemptions = new Map();
    if (rules.length) for (const h of history) {
      if (!Array.isArray(h?.visualCorrections)) continue;
      const active = h.visualCorrections.filter(c => c?.mode === 'video' || c?.mode === 'similar').map(c => c.rule);
      if (active?.length) exemptions.set(h.id, new Set(active.sort()));
    }
    const exactKey = JSON.stringify([...exemptions].map(([id, set]) => [id, [...set]]).sort());
    if (scope === visualScope && visualProfile === profileName && exactKey === visualExemptionKey) return;
    visualExemptions = exemptions;
    visualExemptionKey = exactKey;
    visualRules = rules;
    visualScope = scope;
    visualProfile = profileName;
    visualGeneration++;
    gen++;
    visualResults.clear();
    visualPause = null;
    indexVisualHits();
  }

  async function checkThumbnail({id, thumbnail, title, channelName}) {
    if (visualPending || !feedActive() || document.hidden || !visualRules.length) return;
    visualPending = true;
    const generation = visualGeneration;
    let result;
    try {
      result = await chrome.runtime.sendMessage({ type: 'mytube-visual-assess',
        video: { id, thumbnail, title, channel: channelName } });
    } catch { /* A disconnected worker releases the waiting previews below. */ }
    visualPending = false;
    if (generation === visualGeneration && result?.code !== 'offscreen') {
      const now = Date.now();
      if (result?.ok && (result.match === '' || visualRules.some(rule => rule.text === result.match))) {
        visualResults.set(thumbnail, { match: result.match, reason: result.reason || '', sampleKey: result.sampleKey, until: now + 3600000 });
      } else {
        const message = result?.error || 'Could not check this thumbnail.';
        const until = Number.isSafeInteger(result?.retryAt) && result.retryAt > now ? result.retryAt : now + 60000;
        if (['image', 'thumbnail'].includes(result?.code)) visualResults.set(thumbnail, { error: message, until });
        else visualPause = { error: message, until, limited: ['limit', 'rate'].includes(result?.code) };
      }
      if (visualResults.size > 512) visualResults.delete(visualResults.keys().next().value);
    }
    schedule();
  }

  function visualMessage(card, video, visual, feedReason, issue, allowPeek) {
    let row = card.querySelector(':scope > .mytube-visual-info');
    if (!visual && !feedReason && !issue && !allowPeek) { row?.remove(); return; }
    const { id, thumbnail } = video;
    const correctionAt = visual ? mytubeVisualCorrection(history, id, visual.match)?.at || 0 : 0;
    const signature = JSON.stringify([navId, visualGeneration, id, thumbnail, visual?.match, visual?.reason,
      visual?.sampleKey, correctionAt, feedReason, issue?.error, issue?.until, allowPeek]);
    if (row?.mytubeSignature === signature) return;
    row?.remove();
    row = document.createElement('div');
    row.className = 'mytube-visual-info';
    row.mytubeSignature = signature;
    card.appendChild(row);
    if (visual || feedReason) {
      row.dataset.review = '';
      const observation = document.createElement('div');
      const label = document.createElement('strong');
      label.textContent = visual ? 'What matched' : 'Why hidden';
      observation.append(label, ' · ', visual ? visual.reason || 'This earlier match saved only the rule.' : feedReason);
      row.appendChild(observation);
    }
    if (visual) {
      const rule = document.createElement('div');
      rule.className = 'rule';
      rule.textContent = 'Thumbnail rule · ' + visual.match;
      row.appendChild(rule);
      addVisualCorrection(card, row, video, visual, correctionAt);
    }
    if (issue) row.append('Thumbnail check · ' + issue.error);
    else if (allowPeek) row.append('Checking thumbnail…');
    if (allowPeek) {
      const peek = document.createElement('button');
      peek.type = 'button';
      peek.textContent = 'Show thumbnail';
      peek.addEventListener('click', e => {
        e.stopPropagation(); e.preventDefault();
        if (!e.isTrusted || liveThumbnail(card) !== thumbnail) return;
        visualPeeks.set(card, { thumbnail, generation: visualGeneration, navId });
        scan();
      });
      row.append(' ', peek);
    }
    if (issue && !issue.limited) {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = 'Retry';
      retry.addEventListener('click', e => {
        e.stopPropagation(); e.preventDefault();
        if (!e.isTrusted || liveThumbnail(card) !== thumbnail) return;
        visualResults.delete(thumbnail);
        visualPause = null;
        visualWait.delete(card);
        schedule();
      });
      row.append(' ', retry);
    }
  }

  function addVisualCorrection(card, row, { id, thumbnail }, visual, expectedAt) {
    const navigation = navId, page = location.href, generation = visualGeneration;
    const request = { type:'mytube-review-correct', id, thumbnail, rule:visual.match,
      sampleKey:visual.sampleKey, profile:visualProfile };
    const actions = document.createElement('div');
    actions.className = 'actions';
    const allow = document.createElement('button');
    allow.type = 'button';
    allow.textContent = 'Allow similar';
    allow.title = 'Use this thumbnail as an allowed example for this rule';
    const context = document.createElement('button');
    context.type = 'button';
    context.textContent = 'Add context';
    context.setAttribute('aria-expanded', 'false');
    const label = document.createElement('label');
    label.textContent = 'What makes this thumbnail okay?';
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 160;
    label.hidden = true;
    label.appendChild(input);
    actions.append(allow, context);
    row.append(actions, label);

    const samePage = () => navigation === navId && page === location.href && recommendationsOn && visualProfile === request.profile;
    async function correct(mode, stamp) {
      try {
        const result = await chrome.runtime.sendMessage({ ...request, mode, expectedAt:stamp,
          note:mode === 'similar' ? input.value.trim() : undefined });
        if (!result?.ok) throw new Error(result?.error || 'Could not save this change. Try again.');
        if (!samePage()) return;
        if (mode === 'undo') notifyFeedback('Correction undone');
        else notifyFeedback('Allowed example saved for this rule', () => {
          if (samePage()) correct('undo', result.at);
        });
        schedule();
      } catch (error) {
        if (samePage()) notifyFeedback(error.message || 'Could not save this change. Try again.');
      } finally {
        allow.disabled = false;
      }
    }
    function apply(event) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.isTrusted || allow.disabled || !card.isConnected || row.parentElement !== card || !samePage() || visualGeneration !== generation ||
        videoIdOf(card).id !== id || liveThumbnail(card) !== thumbnail) return;
      allow.disabled = true;
      correct('similar', expectedAt);
    }
    allow.addEventListener('click', apply);
    context.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      if (!event.isTrusted) return;
      label.hidden = !label.hidden;
      context.setAttribute('aria-expanded', String(!label.hidden));
      if (!label.hidden) input.focus({ preventScroll:true });
    });
    row.addEventListener('click', event => event.stopPropagation());
    row.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.target !== input || event.isComposing) return;
      if (event.key === 'Enter') apply(event);
      if (event.key === 'Escape') {
        event.preventDefault();
        label.hidden = true;
        context.setAttribute('aria-expanded', 'false');
        context.focus({ preventScroll:true });
      }
    });
    row.addEventListener('keyup', event => event.stopPropagation());
  }

  function renderAi(card, hit, entry, watchManual, useTranscript = false) {
    let row = card.querySelector(':scope > .mytube-ai, .mytube-bar > .mytube-ai');
    if (!hit.ai || !hit.c.title) { if (row) row.remove(); return; }
    const bar = !watchManual && location.pathname === '/' && card.querySelector('.mytube-bar');
    const parent = bar || card;
    if (row?.parentElement === parent && row.dataset.id === hit.c.id && row.mytubeEntry === entry && row.mytubeUseTranscript === useTranscript) return;
    if (!row) {
      row = document.createElement('div');
      row.className = 'mytube-ai';
    }
    if (row.parentElement !== parent) parent.appendChild(row);
    row.dataset.id = hit.c.id;
    row.mytubeEntry = entry;
    row.mytubeUseTranscript = useTranscript;
    if (entry?.ok) {
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = 'AI · ' + (bar && entry.verdict === 'watch' ? 'Watch' : aiLabels[entry.verdict]);
      if (bar) { summary.title = 'AI assessment · ' + aiLabels[entry.verdict]; summary.setAttribute('aria-label', summary.title); }
      summary.addEventListener('click', (event) => event.stopPropagation());
      const reason = document.createElement('p');
      reason.textContent = entry.reason + ' (' + aiSources[entry.source] + ')';
      details.append(summary, reason);
      row.replaceChildren(details);
      if (!useTranscript) return;
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.disabled = !!entry?.pending || (['limit', 'rate'].includes(entry?.code) && entry.retryAt > Date.now());
    const label = useTranscript ? 'Use open transcript' : entry?.pending ? 'Assessing…' : entry?.error ? 'Retry assessment' : 'Assess with AI';
    button.textContent = bar && !entry?.error ? (entry?.pending ? 'AI…' : 'AI') : label;
    if (bar) { button.title = label; button.setAttribute('aria-label', label); }
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!event.isTrusted) return;
      if (watchManual) { watchManual(); return; }
      const current = cache.get(card);
      if (current?.ai && current.c.id === videoIdOf(card).id && feedActive() && feedSurface(card, pageType())) {
        requestAi(current.ai, true);
      }
    });
    if (useTranscript) row.appendChild(button);
    else row.replaceChildren(button);
    if (entry?.error) {
      const error = document.createElement('p');
      const when = entry.retryAt ? new Date(entry.retryAt).toLocaleString('en', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
      error.textContent = entry.error + (when ? ' Next automatic attempt at ' + when + '.' : '');
      if (bar) {
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = ['limit', 'rate'].includes(entry.code) ? 'AI paused' : 'AI info';
        summary.title = 'AI assessment unavailable';
        summary.setAttribute('aria-label', summary.title);
        summary.addEventListener('click', event => event.stopPropagation());
        details.append(summary, error, button);
        row.replaceChildren(details);
      } else row.appendChild(error);
    }
  }

  function freshWatchText(node, id) {
    if (!node || !node.getClientRects().length) return '';
    const text = (node.textContent || '').trim();
    const previous = previousWatchText.get(node);
    if (previous && previous.id !== id && previous.text === text) return '';
    return typeof node.innerText === 'string' ? node.innerText.trim() : text;
  }

  function currentWatchAssessment() {
    if (watchNavigating || location.pathname !== '/watch') return null;
    const id = new URLSearchParams(location.search).get('v');
    if (!/^[\w-]{11}$/.test(id || '')) return null;
    const root = Array.from(document.querySelectorAll('ytd-watch-flexy[video-id]'))
      .find(el => el.getAttribute('video-id') === id && el.getClientRects().length);
    const heading = root?.querySelector(watchHeading);
    const title = freshWatchText(heading, id);
    if (!title) return null;
    const metadata = heading.closest('ytd-watch-metadata');
    if (!metadata?.parentElement) return null;
    const owner = metadata.querySelector('#channel-name a[href], ytd-channel-name a[href]');
    const player = root.querySelector('#movie_player:not(.ad-showing) video');
    const duration = player?.readyState >= 1 && Number.isFinite(player.duration) ? Math.round(player.duration) : null;
    const c = { id, title, titleLen: title.length, channelName: freshWatchText(owner, id), channelKey: channelKeyFromHref(owner?.getAttribute('href')),
      duration, views: null, ageDays: null, watchedPct: 0, live: false, upcoming: false, short: false };
    const ai = aiInput(c, score(c, 'related').ctx);
    const panel = root.querySelector(transcriptPanel + '[visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"]');
    return { root, metadata, panel, c, ai };
  }

  function assessCurrentWatch() {
    const view = currentWatchAssessment();
    if (!view || !recommendationsOn || !S.ai?.enabled) return;
    const { c, ai, metadata, panel } = view;
    const video = { ...ai.video };
    const description = freshWatchText(metadata.querySelector('#description-inline-expander'), c.id);
    if (description) video.description = description.replace(/\s+/g, ' ').slice(0, 1500);
    if (panel?.getClientRects().length) {
      const lines = Array.from(panel.querySelectorAll(transcriptLine), el => freshWatchText(el, c.id)).filter(Boolean);
      const text = lines.join(' ').replace(/\s+/g, ' ');
      if (text) {
        const mid = Math.floor((text.length - 1500) / 2);
        video.transcript = text.length <= 4800 ? text : [text.slice(0, 1500), text.slice(mid, mid + 1500), text.slice(-1500)].join(' […] ');
      }
    }
    const key = JSON.stringify([video, ai.signals]);
    watchAiChoice = { base: ai.key, key, transcript: !!video.transcript };
    requestAi({ ...ai, video, key }, true);
  }

  function renderWatchAi() {
    let host = document.getElementById('mytube-watch-ai');
    const view = recommendationsOn && S.ai?.enabled ? currentWatchAssessment() : null;
    if (!view) { if (host) host.remove(); return; }
    if (host && host.parentElement !== view.metadata.parentElement) { host.remove(); host = null; }
    if (!host) {
      host = document.createElement('div');
      host.id = 'mytube-watch-ai';
      view.metadata.insertAdjacentElement('beforebegin', host);
    }
    const choice = watchAiChoice?.base === view.ai.key ? watchAiChoice : null;
    const entry = aiResults.get(choice ? choice.key : view.ai.key);
    const useTranscript = !!(entry?.ok && entry.source !== 'captions' && !choice?.transcript
      && freshWatchText(view.panel?.querySelector(transcriptLine), view.c.id));
    renderAi(host, view, entry, assessCurrentWatch, useTranscript);
  }

  function feedDecision(cfg, res, page, c, decision, visualMatch, variety) {
    const s = res.total;
    if (cfg.enabled === false || cfg.pages?.[page] === false) return {state:'', note:''};
    let state = s < cfg.hideBelow ? 'hide' : s < cfg.dimBelow ? 'dim' : '';
    const wanted = decision?.vote === 'want' || decision?.vote === 'love';
    const ctx = res.ctx;
    const voteNotice = decision?.why?.includes(MYTUBE_LESS_SIMILAR) ? 'You asked for fewer similar videos' : VOTE_NOTICE[decision?.vote] || 'Skipped';
    let note = decision?.hide ? voteNotice :
      visualMatch ? 'Hidden by thumbnail rule · ' + visualMatch :
      ctx.blockedChannel ? 'Blocked channel · ' + ctx.blockedChannel :
      ctx.hiddenFormat ? 'Hidden format · ' + ctx.hiddenFormat :
      ctx.hiddenTitle ? 'Hidden title phrase · ' + ctx.hiddenTitle : ctx.focusReason || res.aiSkipReason || '';
    if (wanted) state = '';
    else if (note) state = 'hide';
    else if (state === 'hide' && ctx.skipReason && s + ctx.skipSimilarityPenalty >= cfg.hideBelow) note = ctx.skipReason;
    if (!variety || state === 'hide') return {state, note};
    variety.seen++;
    const ch = c.channelKey || c.channelName || '';
    const n = ch ? variety.shown[ch] || 0 : 0;
    const focused = cfg.filterMode === 'focused' && page === 'home';
    const discoveryScore = s - (focused ? ctx.keywordBonus || 0 : 0);
    let discoveryHidden = false;
    if (!wanted && discoveryScore <= 0) {
      // One discovery can seed an otherwise empty feed. From then on Focused
      // budgets new channels against the cards actually kept on screen.
      const share = Number(cfg.explore) || 0;
      const room = focused ? variety.explored === 0 || (variety.explored + 1) * 100 <= share * (variety.selected + 1) :
        variety.explored * 100 < share * variety.seen;
      if (state === '' && discoveryScore === 0 && ch && !n && share > 0 && room) {
        variety.explored++;
        note = 'explore: new channel';
      } else {
        state = 'hide';
        discoveryHidden = true;
        if (ctx.skipReason && discoveryScore + ctx.skipSimilarityPenalty >= 0) note = ctx.skipReason;
        else if (focused && ctx.keywordBonus > 0 && s > 0) note = 'No single liked or well-watched title supports these words together.';
        else if (focused && discoveryScore === 0 && share > 0 && !room) note = 'No positive match. The new-channel allowance is full.';
        else note = 'Only positive recommendations are shown on this page.';
      }
    } else if (!wanted && cfg.perChannel && ch && n >= cfg.perChannel) {
      state = 'hide';
      note = `channel cap: ${cfg.perChannel} per page`;
    }
    if (state !== 'hide') {
      variety.selected++;
      if (ch) variety.shown[ch] = n + 1;
    }
    return {state, note, discoveryHidden};
  }

  function applyCard(card, res, page, c, visualMatch = '') {
    const s = res.total;
    const gate = gateOn && S.onlyPositive?.[page];
    const decision = profile.decisions?.[c.id];
    const {state, note, discoveryHidden} = feedDecision(S, res, page, c, decision, visualMatch, gate ? mix : null);
    const explicitlyHidden = !!(res.ctx.hiddenFormat || res.ctx.hiddenTitle || res.ctx.blockedChannel || res.ctx.focusReason);
    if (note === 'explore: new channel') card.setAttribute('data-mytube-explore', '');
    else if (card.hasAttribute('data-mytube-explore')) card.removeAttribute('data-mytube-explore');
    const shown = state === 'hide' && revealed ? 'dim' : state;
    const hit = cache.get(card);
    // A result that arrives after a local recommendation was on screen can
    // fade that card out. Initial filtering and explicit feedback apply at once.
    const aiHide = shown === 'hide' && !decision?.hide && !explicitlyHidden && !visualMatch && hit && s < hit.base.total
      && (res.aiSkipReason || s < S.hideBelow || (gate && s <= 0)) && card.getAttribute('data-mytube-ready') === c.id;
    let fading = aiHide && card.hasAttribute('data-mytube-ai-exit') && card.getAttribute('data-mytube-rec') === 'hide';
    if (aiHide && !fading && hit.localShownAt != null && performance.now() - hit.localShownAt >= 64
      && !document.hidden && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const rect = card.getBoundingClientRect();
      fading = rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < document.documentElement.clientHeight
        && rect.right > 0 && rect.left < document.documentElement.clientWidth;
    }
    card.toggleAttribute('data-mytube-ai-exit', !!fading);
    if (hit) {
      hit.discoveryHidden = !!discoveryHidden;
      if (shown !== 'hide' && !revealed && res === hit.base) hit.localShownAt ??= performance.now();
      else delete hit.localShownAt;
    }
    if (shown) card.setAttribute('data-mytube-rec', shown);
    else if (card.hasAttribute('data-mytube-rec')) card.removeAttribute('data-mytube-rec');
    ensureBar(card, c, page);

    const sortable = S.sort && (page === 'home' || page === 'subs') && card.localName === 'ytd-rich-item-renderer';
    const order = sortable ? String(-Math.round(s)) : '';
    if (!fading && card.style.order !== order) card.style.order = order;

    let badge = card.querySelector(':scope > .mytube-score');
    if (S.showScore) {
      card.setAttribute('data-mytube-score', String(s));
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'mytube-score';
        card.appendChild(badge);
      }
      const badgeText = (s > 0 ? '+' : '') + s;
      if (badge.textContent !== badgeText) badge.textContent = badgeText;
      badge.className = 'mytube-score' + (s < 0 ? ' neg' : s > 0 ? ' pos' : '');
      const why = note ? [...res.why, note] : res.why;
      badge.title = why.length ? why.join('\n') : 'No rule matched';
    } else {
      if (card.hasAttribute('data-mytube-score')) card.removeAttribute('data-mytube-score');
      if (badge) badge.remove();
    }
    if (hit && state === 'hide') {
      const scoreReason = 'Score ' + s + ' (hide below ' + S.hideBelow + ')' +
        (res.why.length ? ' · ' + res.why.join(' · ') : '');
      hit.hiddenReason = note || scoreReason;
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
    writeHistory('tag', e, { tag: tagId, selected: cur.has(tagId) }).catch(reportHistoryError);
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
    const label = bar.querySelector('.lbl');
    const labelText = current.size ? 'Tags' : ask ? 'How was it?' : 'MyTube';
    if (label.textContent !== labelText) label.textContent = labelText;
  }

  function askVerdict(id) {
    if (askFor === id) return;
    askFor = id;
    renderTagBar();
  }

  // YouTube may create the thumbnail before filling its link, title or channel.
  // Give hydration a short window, then release unfamiliar/non-video layouts.
  function metadataDeadline(card, id, now) {
    let wait = waitingForMetadata.get(card);
    if (!wait || wait.id !== id) {
      wait = { id, until: now + 500 };
      waitingForMetadata.set(card, wait);
    }
    return wait.until;
  }

  function scan() {
    try { scanCards(); }
    catch (err) {
      screeningFailed = true;
      updateScreening();
      console.warn('MyTube could not finish filtering cards.', err);
    }
  }

  function scanCards() {
    if (!recommendationsOn) return;
    if (watchNavigating) return;
    updateScreening();
    if (!historyReady && !storageTimedOut && !screeningFailed) return;
    const page = pageType();
    if (page === 'related') renderTagBar(); else { const vb = document.getElementById('mytube-tags'); if (vb) vb.remove(); }
    const active = feedActive();
    const currentVideo = location.pathname === '/watch' ? new URLSearchParams(location.search).get('v') : '';
    if ((active || currentVideo) && S.ai?.enabled) refreshAiPeriod();
    renderWatchAi();
    if (!active) {
      if (feedWasActive) clearFeed();
      return;
    }
    feedWasActive = true;
    gateOn = gateReady(S, profile, page);
    mix = newMix();
    const counts = { scored: 0, hidden: 0, dimmed: 0, cards: 0, titled: 0, bars: 0 };
    const candidates = [];
    assessmentCards = [];
    const reviewBatch = [];
    const now = performance.now();
    const wallTime = Date.now();
    if (visualPause && visualPause.until <= wallTime) visualPause = null;
    let nextVisual = null;
    let visualDistance = Infinity;
    let newlyReady = false;
    let pauseShown = false;
    let nextDeadline = Infinity;
    const cards = Array.from(document.querySelectorAll(CARD_SEL));
    const available = availableFeedCards(cards, page);
    for (const card of cards) {
      if (card.parentElement && card.parentElement.closest(CARD_SEL)) continue; // nested card
      if (!available.has(card)) {
        if (cache.has(card) || card.hasAttribute('data-mytube-ready')) {
          clearCard(card);
          card.removeAttribute('data-mytube-ready');
          cache.delete(card);
        }
        continue;
      }
      const { id } = videoIdOf(card);
      if (!id) {
        clearCard(card);
        cache.delete(card);
        const until = metadataDeadline(card, '', now);
        if (until > now) nextDeadline = Math.min(nextDeadline, until);
        else card.setAttribute('data-mytube-ready', '');
        continue;
      }
      counts.cards++;
      const sig = `${gen}|${page}|${id}|${watchedPctOf(card)}|${(profile.votes && profile.votes[id]) || ''}|${((profile.whys && profile.whys[id]) || []).join(',')}`;
      let hit = cache.get(card);
      if (!hit || hit.sig !== sig || hit.titleLen === 0) {
        const c = extract(card);
        if (!c) { clearCard(card); continue; }
        if ((!c.title || (!c.channelKey && !c.channelName)) && !card.hasAttribute('data-mytube-ready')) {
          const until = metadataDeadline(card, id, now);
          if (until > now) { nextDeadline = Math.min(nextDeadline, until); continue; }
        }
        const base = score(c, page);
        hit = { sig, base, res: base, titleLen: c.titleLen, c,
          ai: S.ai?.enabled && !base.ctx.hiddenFormat && !base.ctx.hiddenTitle && !base.ctx.blockedChannel &&
            !base.ctx.focusReason && !profile.decisions?.[id]?.hide ? aiInput(c, base.ctx) : null };
        cache.set(card, hit);
      }
      hit.res = hit.base;
      let assessment;
      if (hit.ai) {
        assessment = aiResults.get(hit.ai.key);
        if (assessment?.ok && !hit.ai.personal) {
          const delta = aiScores[assessment.verdict];
          const why = 'AI · ' + aiLabels[assessment.verdict] + ' (' + (delta > 0 ? '+' : '') + delta + '): ' + assessment.reason;
          hit.res = { total: hit.base.total + delta, why: [...hit.base.why, why], ctx: hit.base.ctx };
          if (assessment.verdict === 'skip' && S.filterMode === 'focused' && page === 'home') {
            hit.res.aiSkipReason = 'ChatGPT · ' + assessment.reason;
          }
        }
      }
      const thumbnail = hit.c.thumbnail = available.get(card);
      const vote = profile.decisions?.[id]?.vote;
      const allowedRules = visualExemptions.get(id);
      const inspect = !!(historyReady && visualRules.length && (!allowedRules || visualRules.some(rule => !allowedRules.has(rule.text))) && thumbnail && id !== currentVideo &&
        vote !== 'want' && vote !== 'love' && !profile.decisions?.[id]?.hide && !hit.base.ctx.hiddenFormat &&
        !hit.base.ctx.hiddenTitle && !hit.base.ctx.blockedChannel && !hit.base.ctx.focusReason);
      // Only a card with an applicable visual rule needs to wait for the
      // replacement. Its original artwork might have a very different verdict.
      const awaitingFrame = inspect && MYTUBE_REPLAY_CARDS.thumbnailKey(card, id) === '';
      const checked = inspect && !awaitingFrame && visualResults.get(thumbnail);
      const remembered = inspect && !awaitingFrame && rememberedMatches.get(thumbnail);
      const visual = checked?.until > wallTime ? checked : remembered?.until > wallTime && remembered.id === id ? remembered : null;
      const peek = visualPeeks.get(card);
      const peeked = peek?.thumbnail === thumbnail && peek.generation === visualGeneration && peek.navId === navId;
      const state = applyCard(card, hit.res, page, hit.c, !peeked && visual?.match);
      const outsideView = (inspect || (hit.ai && !hit.ai.personal)) && MYTUBE_WHOLE_ROWS.outsideViewport(card);
      const unchecked = inspect && (!visual || visual.error) && state !== 'hide' && !revealed;
      const needsVisualCheck = unchecked && !awaitingFrame && !peeked && !outsideView;
      let allowPeek = false;
      let issue;
      if (inspect && visual) nextDeadline = Math.min(nextDeadline, now + visual.until - wallTime);
      if (needsVisualCheck && !document.hidden) {
        const height = document.documentElement.clientHeight;
        const distance = viewportDistance(card);
        if (distance < height / 2) {
          if (visual?.error) { issue = visual; allowPeek = true; }
          else if (visualPause) {
            if (!pauseShown && distance === 0) { issue = visualPause; pauseShown = true; }
            nextDeadline = Math.min(nextDeadline, now + visualPause.until - wallTime);
            allowPeek = true;
          } else {
            let wait = visualWait.get(card);
            if (wait?.thumbnail !== thumbnail || wait.generation !== visualGeneration) {
              wait = { generation: visualGeneration, thumbnail, until: now + 2000 };
              visualWait.set(card, wait);
            }
            allowPeek = now >= wait.until;
            if (!allowPeek) nextDeadline = Math.min(nextDeadline, wait.until);
            if (distance < visualDistance) { nextVisual = { card, video: hit.c }; visualDistance = distance; }
          }
        } else visualWait.delete(card);
      }
      card.toggleAttribute('data-mytube-visual-wait', !!unchecked && !peeked);
      const shownMatch = (revealed || peeked) && visual?.match ? visual : null;
      visualMessage(card, hit.c, shownMatch, !shownMatch && revealed && state === 'hide' ? hit.hiddenReason : '',
        issue, allowPeek && !peeked);
      if (state === 'hide' && historyReady && !revealed) {
        const isVisual = !peeked && !!visual?.match;
        const row = { id, type: isVisual ? 'visual' : 'feed', thumbnail: thumbnail || '', title: hit.c.title,
          channel: hit.c.channelName, profile: S.ai?.profile || '', rule: isVisual ? visual.match : '',
          reason: isVisual ? visual.reason || '' : hit.hiddenReason, sampleKey: isVisual ? visual.sampleKey : undefined };
        const signature = JSON.stringify(row);
        if (recordedHides.get(card) !== signature) {
          recordedHides.set(card, signature);
          row.at = wallTime;
          reviewBatch.push({ card, signature, row });
        }
      }
      if (card.getAttribute('data-mytube-ready') !== id) {
        card.setAttribute('data-mytube-ready', id);
        newlyReady = true;
      }
      renderAi(card, hit, assessment);
      const text = !!(!outsideView && hit.ai && !hit.ai.personal && hit.c.title && !visual?.match && (!assessment || assessment.pending) &&
        (state !== 'hide' || hit.discoveryHidden) && (!unchecked || visualPause || visual?.error));
      if (text && !assessment) candidates.push({ card, input: hit.ai, state, discovery:hit.discoveryHidden });
      if (text || needsVisualCheck) assessmentCards.push({ card, id, state, text, visual:needsVisualCheck, discovery:hit.discoveryHidden });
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
    for (let i = 0; i < reviewBatch.length; i += 150) {
      const batch = reviewBatch.slice(i, i + 150);
      const retry = () => {
        for (const { card, signature } of batch) if (recordedHides.get(card) === signature) recordedHides.delete(card);
      };
      chrome.runtime.sendMessage({ type: 'mytube-record-hidden', items: batch.map(entry => entry.row) })
        .then(reply => { if (!reply?.ok) retry(); }, retry);
    }
    clearTimeout(metadataTimer);
    if (Number.isFinite(nextDeadline)) metadataTimer = setTimeout(schedule, Math.max(1, nextDeadline - performance.now()));
    updateChip(counts.hidden, S.hiddenChip && (counts.scored > 0 || revealed));
    // Measure after feedback changes the card heights, before newly revealed
    // cards paint or an automatic assessment leaves the page.
    if (newlyReady || nextVisual || candidates.length) MYTUBE_WHOLE_ROWS.refresh(newlyReady);
    if (nextVisual && !MYTUBE_WHOLE_ROWS.outsideViewport(nextVisual.card)) checkThumbnail(nextVisual.video);
    assessNearViewport(candidates, counts.scored === counts.hidden && S.onlyPositive?.[page]);
  }

  function updateChip(n, enabled = false) {
    let tools = document.getElementById('mytube-review-tools');
    if (!enabled || !feedActive() || (!n && !hasHiddenReview && !revealed)) { tools?.remove(); return; }
    if (!tools) {
      tools = document.createElement('div');
      tools.id = 'mytube-review-tools';
      tools.setAttribute('role', 'group');
      tools.setAttribute('aria-label', 'MyTube hidden videos');
      const chip = document.createElement('button');
      chip.id = 'mytube-chip';
      chip.type = 'button';
      chip.addEventListener('click', event => {
        if (!event.isTrusted) return;
        revealed = !revealed;
        log('reveal', { page: pageType(), hidden: stats.hidden, on: revealed });
        gen++; scan();
      });
      const review = document.createElement('button');
      review.type = 'button';
      review.id = 'mytube-review-open';
      review.textContent = 'Review hidden';
      review.addEventListener('click', event => {
        if (event.isTrusted) chrome.runtime.sendMessage({ type: 'mytube-open-review' }).catch(() => {});
      });
      tools.append(chip, review);
      document.documentElement.appendChild(tools);
    }
    const chip = tools.firstElementChild;
    chip.hidden = !n && !revealed;
    const text = revealed ? 'Hide again' : `Show ${n} hidden`;
    if (chip.textContent !== text) chip.textContent = text;
    chip.setAttribute('aria-pressed', String(revealed));
    chip.title = 'Show or hide filtered videos on this page';
    chip.classList.toggle('on', revealed);
  }

  function schedule() {
    if (!recommendationsOn || timer) return;
    timer = requestAnimationFrame(() => { timer = 0; scan(); });
  }

  function clearFeed() {
    clearTimeout(metadataTimer);
    for (const card of document.querySelectorAll('[data-mytube-ready],[data-mytube-rec],[data-mytube-visual-wait]')) {
      clearCard(card);
      card.removeAttribute('data-mytube-ready');
      cache.delete(card);
    }
    feedWasActive = false;
    assessmentCards = [];
    revealed = false;
    skipPicker = null;
    clearTimeout(noticeTimer);
    document.getElementById('mytube-feedback-notice')?.remove();
    stats = { scored: 0, hidden: 0, dimmed: 0 };
    updateChip(0);
  }

  function clearAll() {
    clearFeed();
    document.getElementById('mytube-watch-ai')?.remove();
  }

  function ensureStyle() {
    if (!document.documentElement || document.getElementById(STYLE_ID)) return;
    const el = document.createElement('style');
    el.id = STYLE_ID;
    el.textContent = CSS;
    (document.head || document.documentElement).appendChild(el);
  }

  function updateScreening() {
    document.documentElement?.toggleAttribute('data-mytube-screening', feedActive() && !screeningFailed && !storageTimedOut);
  }

  function allowSlowStorage() {
    if (storageDeadline || historyReady || storageTimedOut) return;
    storageDeadline = setTimeout(() => {
      storageDeadline = 0;
      storageTimedOut = true;
      updateScreening();
      schedule();
    }, 1500);
  }

  // Called synchronously by the isolated content script at document_start.
  // Installing this ahead of the storage reads also covers a hard reload.
  function preparePage() {
    const start = () => { ensureStyle(); updateScreening(); };
    if (document.documentElement) start();
    else {
      const root = new MutationObserver(() => {
        if (document.documentElement) { root.disconnect(); start(); }
      });
      root.observe(document, { childList: true });
    }
    allowSlowStorage();
  }

  function onNavigateStart() {
    if (watchNavigating) return;
    watchNavigating = true;
    assessmentCards = [];
    updateChip(0);
    document.getElementById('mytube-feedback-notice')?.remove();
    if (!S?.ai?.enabled) return;
    watchAiChoice = null;
    document.getElementById('mytube-watch-ai')?.remove();
    // Polymer can keep the old nodes in place while moving to another video. Only accept their
    // contents again after YouTube replaces the node or updates its text for the new video.
    for (const root of document.querySelectorAll('ytd-watch-flexy[video-id]')) {
      const id = root.getAttribute('video-id');
      for (const node of root.querySelectorAll(watchHeading + ', #description-inline-expander, #channel-name a[href], ytd-channel-name a[href], ' + transcriptLine)) {
        previousWatchText.set(node, { id, text: (node.textContent || '').trim() });
      }
    }
  }

  function onNavigate() {
    watchNavigating = false;
    revealed = false;
    skipPicker = null;
    assessmentCards = [];
    updateChip(0);
    document.getElementById('mytube-feedback-notice')?.remove();
    navId++;
    seen.clear();
    updateScreening();
    schedule();
  }

  function onFullscreen() {
    if (document.fullscreenElement) {
      updateChip(0);
      document.getElementById('mytube-feedback-notice')?.remove();
    }
    updateScreening();
    schedule();
  }

  // Clicks on cards → "click" events with the card's score at the time (attached in startObserver).
  function onCardClick(e) {
    if (!feedActive() || !e.isTrusted || (e.type === 'auxclick' ? e.button !== 1 : e.button !== 0)
      || e.target?.closest?.(OWN_UI)) return;
    const a = e.target && e.target.closest && e.target.closest('a[href*="/watch?v="], a[href^="/shorts/"]');
    if (!a) return;
    const card = a.closest(CARD_SEL);
    if (!card || !feedSurface(card, pageType())) return;
    const { id } = videoIdOf(card);
    const target = new URL(a.href, location.href);
    const targetId = target.pathname === '/watch' ? target.searchParams.get('v') : target.pathname.match(/^\/shorts\/([\w-]+)\/?$/)?.[1];
    if (!id || target.origin !== location.origin || targetId !== id) return;
    const hit = cache.get(card);
    log('click', { videoId: id, page: pageType(), score: hit ? hit.res.total : null, state: card.getAttribute('data-mytube-rec') || 'shown', title: hit && hit.c ? hit.c.title : '', channelKey: hit && hit.c ? hit.c.channelKey : '' });
    if (!recommendationsOn || !S?.learn?.enabled) return;
    const c = hit?.c?.id === id ? hit.c : extract(card);
    if (c) writeHistory('open', { id, title: c.title, author: c.channelName, key: c.channelKey, duration: c.duration, at: Date.now() }).catch(reportHistoryError);
  }

  function startObserver() {
    if (observer) return;
    observer = new MutationObserver(onFeedChanges);
    observer.observe(document, { childList: true, subtree: true, characterData: true, attributes: true,
      attributeFilter: ['href', 'title', 'overlay-style', 'src', 'srcset', 'hidden', 'inert', 'aria-hidden', 'style', 'class', 'video-id', 'visibility', 'subscribed'] });
    document.addEventListener('yt-navigate-finish', onNavigate);
    document.addEventListener('yt-navigate-start', onNavigateStart);
    window.addEventListener('popstate', onNavigate);
    document.addEventListener('click', onCardClick, true);
    document.addEventListener('auxclick', onCardClick, true);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('fullscreenchange', onFullscreen);
    document.addEventListener('mytube-whole-rows-change', onAiScroll);
    document.addEventListener('mytube-replay-card-change', onAiScroll);
    document.addEventListener('load', onThumbnailLoad, true);
    window.addEventListener('scroll', onAiScroll, { passive: true });
    window.addEventListener('resize', schedule);
  }

  function onFeedChanges(records) {
    if (!feedActive()) {
      // Playback progress and sidebar updates do not affect the current
      // video's tags or its manual assessment button.
      if (!watchNavigating && location.pathname === '/watch' && records.some(r => {
        const el = r.target.nodeType === 1 ? r.target : r.target.parentElement;
        if (!el || el.closest(OWN_UI)) return false;
        const metadata = 'ytd-watch-metadata, ' + transcriptPanel;
        if (el.closest(metadata)) return true;
        if (r.attributeName === 'video-id' && el.matches('ytd-watch-flexy')) return true;
        return Array.from(r.addedNodes).some(node => node.nodeType === 1 &&
          !node.matches(OWN_UI) && (node.matches(metadata) || node.querySelector(metadata)));
      })) schedule();
      return;
    }
    const changed = new Set();
    let rescan = false;
    for (const r of records) {
      const el = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      if (!el || el.closest(OWN_UI)) continue;
      if (r.type === 'attributes' && ['hidden','inert','aria-hidden','style','class'].includes(r.attributeName)) {
        if (el.matches(CARD_SEL) || el.querySelector(CARD_SEL) ||
          (visualRules.length && el.closest(CARD_SEL) && (el.localName === 'img' || el.querySelector('img')))) rescan = true;
        continue;
      }
      if ((r.attributeName === 'src' || r.attributeName === 'srcset') &&
          (!visualRules.length || !['img', 'source'].includes(el.localName) || !el.closest(CARD_SEL))) continue;
      const nodes = r.type === 'childList' ? [...r.addedNodes, ...r.removedNodes] : [];
      if (nodes.length && nodes.every(n => n.nodeType === 1 && n.matches(OWN_UI))) continue;
      let card = el.closest(CARD_SEL);
      if (card) {
        for (let parent; (parent = card.parentElement?.closest(CARD_SEL));) card = parent;
        changed.add(card);
      } else {
        // Renderers can also be repurposed while detached and reinserted with
        // the previous video's ready marker still on them.
        for (const node of r.addedNodes) {
          if (node.nodeType !== 1 || !node.isConnected) continue;
          if (node.hasAttribute('data-mytube-ready')) changed.add(node);
          else if (node.firstElementChild) {
            for (const ready of node.querySelectorAll('[data-mytube-ready]')) changed.add(ready);
          }
        }
        if (!rescan) rescan = nodes.some(n => n.nodeType === 1 && (n.matches(CARD_SEL) || n.querySelector(CARD_SEL)))
          || (location.pathname === '/watch' && !!el.closest('ytd-watch-flexy'));
      }
    }
    if (!changed.size && !rescan) return;
    updateScreening();
    let revisedVisibleCard = false;
    for (const card of changed) {
      const hit = cache.get(card);
      const ready = card.getAttribute('data-mytube-ready');
      const id = videoIdOf(card).id;
      if (ready && hit && ready === id) {
        const c = extract(card);
        if (c && Object.keys(c).every(key => c[key] === hit.c[key])) continue;
        // A title or channel can change inside YouTube's own animation frame.
        // Commit the revised verdict before that frame is painted.
        revisedVisibleCard = true;
      } else if (ready !== null && ready !== id) {
        card.removeAttribute('data-mytube-ready');
      }
      cache.delete(card);
      rescan = true;
    }
    if (revisedVisibleCard) scan();
    else if (rescan) schedule();
  }

  function onAiScroll() {
    if (feedActive() && (visualRules.length || (S?.ai?.enabled && !aiPending && !aiPause && aiRequests < 4))) schedule();
  }

  function onThumbnailLoad(event) {
    if (!feedActive() || !visualRules.length || event.target.localName !== 'img') return;
    let card = event.target.closest(CARD_SEL);
    if (!card) return;
    for (let parent; (parent = card.parentElement?.closest(CARD_SEL));) card = parent;
    const c = cache.get(card)?.c;
    if (c && mytubeThumbnailUrl(event.target.currentSrc || event.target.getAttribute('src'), c.id) &&
      c.thumbnail !== liveThumbnail(card)) { cache.delete(card); scan(); }
  }

  function onVisibility() {
    if (!document.hidden && (visualRules.length || S?.ai?.enabled)) schedule();
  }

  function stopObserver() {
    if (!observer) return;
    observer.disconnect();
    observer = null;
    document.removeEventListener('yt-navigate-finish', onNavigate);
    document.removeEventListener('yt-navigate-start', onNavigateStart);
    window.removeEventListener('popstate', onNavigate);
    watchNavigating = false;
    watchAiChoice = null;
    document.removeEventListener('click', onCardClick, true);
    document.removeEventListener('auxclick', onCardClick, true);
    document.removeEventListener('visibilitychange', onVisibility);
    document.removeEventListener('fullscreenchange', onFullscreen);
    document.removeEventListener('mytube-whole-rows-change', onAiScroll);
    document.removeEventListener('mytube-replay-card-change', onAiScroll);
    document.removeEventListener('load', onThumbnailLoad, true);
    window.removeEventListener('scroll', onAiScroll);
    window.removeEventListener('resize', schedule);
  }

  // ---------- watch history ----------
  function loadHistory() {
    if (historyLoaded) return;
    historyLoaded = true;
    chrome.storage.local.get(['history', 'mytubeVisualHits', 'mytubeHasHiddenReview'], (d) => {
      history = Array.isArray(d && d.history) ? d.history : [];
      hasHiddenReview = !!d?.mytubeHasHiddenReview;
      visualHits = d?.mytubeVisualHits;
      updateVisualRules();
      indexVisualHits();
      historyReady = true;
      clearTimeout(storageDeadline);
      storageDeadline = 0;
      storageTimedOut = false;
      updateAiHistory();
      rebuildProfile();
      schedule();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.mytubeHasHiddenReview) {
        hasHiddenReview = !!changes.mytubeHasHiddenReview.newValue;
        schedule();
      }
      if (changes.mytubeVisualHits) {
        visualHits = changes.mytubeVisualHits.newValue;
        indexVisualHits();
        schedule();
      }
      if (!changes.history) return;
      history = Array.isArray(changes.history.newValue) ? changes.history.newValue : [];
      updateVisualRules();
      schedule();
      updateAiHistory();
      clearTimeout(profileTimer);
      profileTimer = setTimeout(() => { rebuildProfile(); schedule(); }, 1000);
    });
  }

  async function writeHistory(kind, entry, fields = {}) {
    const { id, title, author, key, duration, at } = entry;
    const result = await chrome.runtime.sendMessage({ type: 'history-change', change: { kind, id, title, author, key, duration, at, ...fields } });
    if (!result?.ok) throw new Error(result?.error || 'Could not save MyTube history.');
    return result;
  }

  function saveCardFeedback(e, expectedFeedbackAt) {
    return writeHistory('feedback', e, { at: e.feedbackAt, vote: e.vote, why: e.why, snoozeUntil: e.snoozeUntil, visualThumbnail: e.visualThumbnail, expectedFeedbackAt });
  }

  function reportHistoryError(err) {
    console.warn('MyTube:', err.message);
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
    }
    e.watched = Math.round(e.watched + Number(rec.watched));
    e.at = Date.now();
    if (Number(rec.duration) > 0) e.duration = Math.round(Number(rec.duration));
    if (rec.title) e.title = String(rec.title);
    if (rec.author) e.author = String(rec.author);
    if (ch) { if (ch.key) e.key = ch.key; if (ch.name) e.author = ch.name; }
    writeHistory('watch', e, { seconds: Number(rec.watched) }).catch(reportHistoryError);
    clearTimeout(profileTimer);
    profileTimer = setTimeout(() => { rebuildProfile(); schedule(); }, 1000);
  }

  // Scores a card-like object with the given settings and profile (used by the options preview).
  function scoreWith(cfg, c, page, prof) {
    const savedS = S, savedIdx = chIndex, savedAvoid = avoidIndex, savedProf = profile;
    S = cfg; indexSettings(); reCache.clear();
    if (prof) profile = prof;
    try {
      const letters = c.title.match(/\p{L}/gu) || [];
      const upper = c.title.match(/\p{Lu}/gu) || [];
      return score({
        id: c.id || 'x', title: c.title, channelName: c.channelName || '', channelKey: c.channelKey || '',
        duration: c.duration === undefined ? null : c.duration, live: !!c.live, upcoming: !!c.upcoming, short: !!c.short, subscribed: !!c.subscribed,
        views: c.views === undefined ? null : c.views, ageDays: c.ageDays === undefined ? null : c.ageDays,
        watchedPct: c.watchedPct || 0, titleLen: c.title.length,
        capsRatio: letters.length >= 8 ? Math.round((upper.length / letters.length) * 100) / 100 : 0,
        exclam: (c.title.match(/!/g) || []).length,
        emoji: (c.title.match(/\p{Extended_Pictographic}/gu) || []).length,
      }, page);
    } finally {
      S = savedS; chIndex = savedIdx; avoidIndex = savedAvoid; profile = savedProf; reCache.clear();
    }
  }

  // ---------- public API ----------
  function setSettings(recs, globallyEnabled) {
    S = recs;
    indexSettings();
    reCache.clear();
    gen++;
    recommendationsOn = !!(S && S.enabled && globallyEnabled !== false);
    updateVisualRules();
    updateScreening();
    const config = recommendationsOn && S.ai?.enabled ? JSON.stringify([S.ai, S.learn?.enabled, S.interests, S.avoid, S.baitWords, S.filterMode, S.reduceClips]) : '';
    if (config !== aiConfig) {
      aiConfig = config;
      aiResults.clear();
      aiRequests = 0;
      aiHistory = config && historyReady && S.learn?.enabled ? aiHistorySignature() : '';
      pauseAi(null);
    }
    if (!config) {
      clearTimeout(aiTimer);
      aiPeriod = '';
    }
    if (recommendationsOn) {
      ensureStyle();
      allowSlowStorage();
      loadHistory();
      startObserver();
      schedule();
    } else {
      clearTimeout(storageDeadline);
      storageDeadline = 0;
      storageTimedOut = false;
      stopObserver();
      cancelAnimationFrame(timer);
      timer = 0;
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
    preparePage, canAssessCard, newMix, feedDecision,
    setSettings, recordWatch, status, schedule, buildProfile, normalizeChannelInput, scoreWith, currentChannel, gateReady, askVerdict, KEYS: MYTUBE_RECS_KEYS,
    // internals, for tests and console debugging
    _: { parseViews, parseAgeDays, tokens, cmp, extract, score, channelKeyFromHref, namedTopicMatch },
  };
})();
