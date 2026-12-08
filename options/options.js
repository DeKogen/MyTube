// Options page. Every change is saved immediately.

const QUALITY_OPTIONS = [
  ['auto', 'Auto (YouTube decides)'],
  ['fit', 'Fit the player (screen scale aware)'],
  ['max', 'Highest available'],
  ['highres', '4320p (8K)'], ['hd2880', '2880p'], ['hd2160', '2160p (4K)'], ['hd1440', '1440p'],
  ['hd1080', '1080p'], ['hd720', '720p'], ['large', '480p'], ['medium', '360p'], ['small', '240p'], ['tiny', '144p'],
];

const KEYS = [
  { k: 'playerHeight', t: 'number', l: 'Player height, px' },
  { k: 'playerWidth', t: 'number', l: 'Player width, px' },
  { k: 'windowHeight', t: 'number', l: 'Window height, px' },
  { k: 'windowWidth', t: 'number', l: 'Window width, px' },
  { k: 'screenHeight', t: 'number', l: 'Screen height, px' },
  { k: 'screenWidth', t: 'number', l: 'Screen width, px' },
  { k: 'dpr', t: 'number', l: 'Screen scale (devicePixelRatio)' },
  { k: 'fullscreen', t: 'bool', l: 'Fullscreen' },
  { k: 'theater', t: 'bool', l: 'Theater mode' },
  { k: 'pip', t: 'bool', l: 'Picture in picture' },
  { k: 'downlink', t: 'number', l: 'Browser-estimated speed, Mbps (capped at 10, often low)' },
  { k: 'effectiveType', t: 'enum', l: 'Browser-reported network type', values: ['slow-2g', '2g', '3g', '4g'] },
  { k: 'saveData', t: 'bool', l: 'Browser data saver is on' },
  { k: 'speedMbps', t: 'number', l: 'Measured speed, Mbps (needs probe)' },
  { k: 'hour', t: 'number', l: 'Hour of day, 0–23' },
  { k: 'live', t: 'bool', l: 'Live stream' },
  { k: 'maxAvailable', t: 'number', l: 'Highest available quality, px' },
];
const KEY_BY = Object.fromEntries(KEYS.map((k) => [k.k, k]));

let S = null;
let saveTimer = 0;
const $ = (id) => document.getElementById(id);

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function save(immediate) {
  clearTimeout(saveTimer);
  if (typeof MYTUBE_PREVIEW !== 'undefined') MYTUBE_PREVIEW.update(S);
  const doSave = async () => {
    await mytubeSave(S);
    $('saved').textContent = 'Saved';
  };
  if (immediate) return doSave();
  saveTimer = setTimeout(doSave, 300);
}

// ---------- toggles ----------
// Which preview scene a toggle group belongs to.
const GROUP_SCENE = { home: 'home', shorts: 'home', thumbs: 'home', promo: 'home', header: 'home', watch: 'watch', player: 'watch', comments: 'comments' };

function renderGroups() {
  const nav = $('nav-groups');
  const root = $('groups');
  if (!nav.children.length) nav.innerHTML = MYTUBE_GROUPS.map(g => `<a href="#g-${g.id}">${esc(g.title)}</a>`).join('');
  root.innerHTML = MYTUBE_GROUPS.map((g) => {
    const items = MYTUBE_REGISTRY.filter((it) => it.group === g.id);
    const selectors = items.filter(it => it.css || it.style || it.words || it.pattern);
    const details = selectors.length ? `<details class="rule-selectors"><summary>Matching rules</summary><dl>${selectors.map(it => {
      const matches = [it.css || it.style, it.words?.join(', '), it.pattern].filter(Boolean);
      return `<dt>${esc(it.label)}</dt>${matches.map(m => `<dd><code>${esc(m)}</code></dd>`).join('')}`;
    }).join('')}</dl></details>` : '';
    return `<section id="g-${g.id}" class="card" data-scene="${GROUP_SCENE[g.id] || 'home'}" hidden><h2>${esc(g.title)}</h2>${items.map(renderToggle).join('')}${details}</section>`;
  }).join('');
}

function switchHtml(attrs, checked) {
  return `<span class="switch"><input type="checkbox" ${attrs}${checked ? ' checked' : ''}><i></i></span>`;
}

function renderToggle(it) {
  const on = !!S.toggles[it.id];
  const dim = it.requires && !it.requires.every((id) => S.toggles[id]);
  return `<label class="toggle${dim ? ' dim' : ''}" data-row="${it.id}">${switchHtml(`data-toggle="${it.id}"`, on)}
    <span class="text"><b>${esc(it.label)}</b>${it.hint ? `<small>${esc(it.hint)}</small>` : ''}</span></label>`;
}

// ---------- preview wiring ----------
let currentScene = '';
function setScene(name) {
  if (name === currentScene) return;
  currentScene = name;
  MYTUBE_PREVIEW.show(name);
  $('tv-caption').textContent = { home: 'Home feed', watch: 'Watch page', comments: 'Comments', quality: 'Quality simulator', recs: 'Sample scores', sb: 'SponsorBlock' }[name] || '';
}

function showSection(moveFocus = false) {
  const target = $(location.hash.slice(1));
  const section = target?.closest('section.card') || $('recs');
  const panel = section.id === 'recs' ? target?.closest('.rec-panel') || $('rec-filter') : null;
  if (panel?.id === 'rec-ai' && !aiProfilesLoaded) refreshAiProfiles();
  for (const el of document.querySelectorAll('section.card')) el.hidden = el !== section;
  for (const el of document.querySelectorAll('.rec-panel')) el.hidden = el !== panel;
  for (const a of document.querySelectorAll('#nav-links a, .subnav a')) {
    const id = a.closest('.subnav') && panel && panel.id !== 'rec-filter' ? panel.id : section.id;
    if (a.hash.slice(1) === id && (!a.closest('.subnav') || panel)) a.setAttribute('aria-current','page');
    else a.removeAttribute('aria-current');
  }
  const active = document.querySelector('#nav-links a[aria-current]');
  $('section-context').textContent = active.closest('.nav-group').querySelector('h2').textContent;
  $('page-title').textContent = active.textContent;
  $('section-picker').value = section.id;
  const hasPreview = !['sync','dataset','io'].includes(section.id);
  $('tv-wrap').hidden = !hasPreview;
  $('mobile-preview').hidden = !hasPreview;
  document.body.dataset.routed = '';
  setScene(section.dataset.scene);
  if (target && target !== section && target !== panel && section.contains(target)) {
    for (let d = target.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
    target.scrollIntoView({block:'center'});
    if (moveFocus) target.focus({preventScroll:true});
  } else if (moveFocus) {
    window.scrollTo(0,0);
    if (!document.activeElement?.closest('#nav-links, .section-select, .subnav')) $('page-title').focus({preventScroll:true});
  }
}

function bindPreview() {
  MYTUBE_PREVIEW.init($('screen'), S);
  for (const group of document.querySelectorAll('.nav-group')) {
    const options = document.createElement('optgroup');
    options.label = group.querySelector('h2').textContent;
    for (const a of group.querySelectorAll('a')) options.append(new Option(a.textContent, a.hash.slice(1)));
    $('section-picker').append(options);
  }
  function navigate(hash) {
    if (location.hash !== hash) history.pushState(null, '', hash);
    showSection(true);
  }
  document.addEventListener('click', e => {
    const link = e.target.closest('#nav-links a, .subnav a');
    if (!link || e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    e.preventDefault();
    navigate(link.hash);
  });
  $('section-picker').addEventListener('change', e => navigate('#' + e.target.value));
  window.addEventListener('hashchange', () => showSection(true));
  $('mobile-preview').addEventListener('click', () => {
    const panel = $('tv-wrap').querySelector('details');
    panel.open = true;
    panel.querySelector('summary').focus();
    panel.scrollIntoView({block:'start'});
  });
  function peekRow(e) {
    const row = e.target.closest('[data-row]');
    MYTUBE_PREVIEW.peek(row?.dataset.row);
  }
  $('groups').addEventListener('mouseover', peekRow);
  $('groups').addEventListener('focusin', peekRow);
  $('groups').addEventListener('focusout', () => MYTUBE_PREVIEW.peek(null));
  $('groups').addEventListener('mouseleave', () => MYTUBE_PREVIEW.peek(null));
  let ghost = true;
  try { ghost = localStorage.getItem('mytube-preview-ghost') !== '0'; } catch (e) { /* storage unavailable */ }
  $('tv-ghost').checked = ghost;
  MYTUBE_PREVIEW.setGhost(ghost);
  $('tv-ghost').addEventListener('change', (e) => {
    MYTUBE_PREVIEW.setGhost(e.target.checked);
    try { localStorage.setItem('mytube-preview-ghost', e.target.checked ? '1' : '0'); } catch (err) { /* ignore */ }
  });
  showSection();
}

// ---------- custom elements ----------
function renderCustom() {
  const root = $('custom-list');
  if (!S.custom.length) {
    root.innerHTML = '<p class="muted">Nothing yet.</p>';
    return;
  }
  root.innerHTML = S.custom
    .map(
      (c, i) => `<div class="custom-item" data-i="${i}">
        <input type="checkbox" data-f="enabled"${c.enabled ? ' checked' : ''}>
        <input data-f="label" value="${esc(c.label)}" placeholder="Name">
        <input data-f="selector" value="${esc(c.selector)}" placeholder="Selector">
        <button class="icon danger" data-act="del" title="Delete">✕</button>
      </div>`
    )
    .join('');
}

function selectorOk(sel) {
  try { document.createDocumentFragment().querySelector(sel); return true; } catch (e) { return false; }
}

// ---------- quality ----------
function qualitySelect(cls, value) {
  return `<select class="${cls}">${QUALITY_OPTIONS.map(([v, l]) => `<option value="${v}"${v === value ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
}

function valueControl(key, value, keyBy) {
  const k = (keyBy || KEY_BY)[key];
  if (!k || k.t === 'string') return `<input class="val" value="${esc(value)}">`;
  if (k.t === 'bool') {
    const v = String(value) === 'true';
    return `<select class="val"><option value="true"${v ? ' selected' : ''}>yes</option><option value="false"${!v ? ' selected' : ''}>no</option></select>`;
  }
  if (k.t === 'enum') {
    return `<select class="val">${k.values.map((v) => `<option value="${v}"${v === value ? ' selected' : ''}>${v}</option>`).join('')}</select>`;
  }
  return `<input class="val" type="number" step="any" value="${esc(value)}">`;
}

function renderRules() {
  const root = $('rules');
  root.innerHTML = S.quality.rules
    .map(
      (r, i) => `<div class="rule${r.enabled ? '' : ' off'}" data-r="${i}">
        <div class="head">
          <input type="checkbox" class="r-enabled"${r.enabled ? ' checked' : ''} title="Enabled">
          <input class="name" value="${esc(r.name)}" placeholder="Rule name">
          ${qualitySelect('r-quality', r.quality)}
          <span>
            <button class="icon" data-act="up" title="Up">↑</button>
            <button class="icon" data-act="down" title="Down">↓</button>
            <button class="icon danger" data-act="del" title="Delete">✕</button>
          </span>
        </div>
        <div class="conds">${r.when.map((w, j) => renderCond(w, j)).join('')}</div>
        <div class="foot"><button class="icon" data-act="addcond">+ condition</button></div>
      </div>`
    )
    .join('');
}

// Operators per key type: strings get contains/!contains/~/=/!=, the rest numeric.
function opsFor(k) {
  if (k && k.t === 'string') return ['contains', '!contains', '~', '=', '!='];
  if (k && (k.t === 'bool' || k.t === 'enum')) return ['=', '!='];
  return MYTUBE_OPS;
}

function renderCond(w, j, keys, keyBy) {
  keys = keys || KEYS;
  keyBy = keyBy || KEY_BY;
  const ops = opsFor(keyBy[w.key]);
  return `<div class="cond" data-c="${j}">
    <select class="key">${keys.map((k) => `<option value="${k.k}"${k.k === w.key ? ' selected' : ''}>${esc(k.l)}</option>`).join('')}</select>
    <select class="op">${ops.map((o) => `<option${o === w.op ? ' selected' : ''}>${o}</option>`).join('')}</select>
    ${valueControl(w.key, w.value, keyBy)}
    <button class="icon danger" data-act="delcond" title="Delete condition">✕</button>
  </div>`;
}

function defaultCondValue(k) {
  if (!k) return 0;
  if (k.t === 'bool') return 'true';
  if (k.t === 'enum') return k.values[0];
  if (k.t === 'string') return '';
  return 0;
}

// ---------- recommendations ----------
const RKEYS = MYTUBE_RECS_KEYS;
const RKEY_BY = Object.fromEntries(RKEYS.map((k) => [k.k, k]));
const PAGE_LABELS = { home: 'Home', subs: 'Subscriptions', search: 'Search', channel: 'Channel pages', other: 'Other pages' };
let HISTORY = [];

function renderRecsStatic() {
  const r = S.recs;
  $('r-enabled').checked = r.enabled;
  for (const mode of document.querySelectorAll('input[name="filterMode"]')) mode.checked = mode.value === r.filterMode;
  $('r-reduce-clips').checked = r.reduceClips;
  updateClipControl();
  $('r-hide').value = r.hideBelow;
  $('r-perch').value = r.perChannel;
  $('r-explore').value = r.explore;
  $('r-dim').value = r.dimBelow;
  $('r-sort').checked = r.sort;
  $('r-score').checked = r.showScore;
  $('r-learn').checked = r.learn.enabled;
  $('r-ai-enabled').checked = r.ai.enabled;
  $('r-ai-visual').checked = r.ai.visualEnabled;
  $('r-ai-scenario').value = r.ai.scenario;
  $('r-ai-minutes').value = r.ai.minutes;
  renderAiProfiles(r.ai.profile);
  $('r-pages').innerHTML = '<div class="pages">' + Object.keys(PAGE_LABELS).map((p) =>
    `<label class="toggle">${switchHtml(`data-page="${p}"`, r.pages[p])}<span class="text">${esc(PAGE_LABELS[p] || p)}</span></label>`).join('') + '</div>';
  $('r-only').innerHTML = '<div class="pages">' + Object.keys(PAGE_LABELS).map((p) =>
    `<label class="toggle">${switchHtml(`data-only="${p}"`, r.onlyPositive[p])}<span class="text">${esc(PAGE_LABELS[p] || p)}</span></label>`).join('') + '</div>';
  $('r-chip').checked = r.hiddenChip;
  $('r-feedback').checked = r.feedback;
  $('r-tagbar').checked = r.tagBar;
  renderTags();
  $('r-interests').value = r.interests.join('\n');
  $('r-avoid').value = r.avoid.join('\n');
  $('r-bait').value = r.baitWords.join('\n');
  $('r-keys-table').innerHTML = RKEYS.map((k) => `<tr><td>${k.k}</td><td>${esc(k.l)}${k.values ? ` (${k.values.join(', ')})` : ''}</td></tr>`).join('');
}

function renderRecsRules() {
  $('r-rules').innerHTML = S.recs.rules
    .map(
      (r, i) => `<div class="rule${r.enabled ? '' : ' off'}" data-r="${i}">
        <div class="head recs">
          <input type="checkbox" class="r-enabled"${r.enabled ? ' checked' : ''} title="Enabled">
          <input class="name" value="${esc(r.name)}" placeholder="Rule name">
          <input class="r-score" type="number" step="5" value="${esc(r.score)}" title="Score (negative is worse)">
          <span>
            <button class="icon" data-act="up" title="Up">↑</button>
            <button class="icon" data-act="down" title="Down">↓</button>
            <button class="icon danger" data-act="del" title="Delete">✕</button>
          </span>
        </div>
        <div class="conds">${r.when.map((w, j) => renderCond(w, j, RKEYS, RKEY_BY)).join('')}</div>
        <div class="foot"><button class="icon" data-act="addcond">+ condition</button></div>
      </div>`
    )
    .join('');
}

const WEIGHTS = [3, 2, 1, 0, -1, -2, -3];
function renderTags() {
  renderTagList($('r-tags'), S.recs.tags);
  renderTagList($('r-cardtags'), S.recs.cardTags);
}
function renderTagList(el, list) {
  el.innerHTML = list.map((t, i) => el.id === 'r-cardtags' && t.weight <= 0 && mytubeFixedSkipReason(t.id) ? '' : `<div class="tag-item" data-i="${i}">
      <input data-f="label" value="${esc(t.label)}" placeholder="Label">
      <select data-f="weight">${WEIGHTS.map((w) => `<option value="${w}"${w === t.weight ? ' selected' : ''}>${w > 0 ? '+' + w : w}</option>`).join('')}</select>
      <label class="inline-check"><input type="checkbox" data-f="words"${t.words ? ' checked' : ''}> words</label>
      <span><button class="icon" data-act="up" title="Up">↑</button><button class="icon" data-act="down" title="Down">↓</button><button class="icon danger" data-act="del" title="Delete">✕</button></span>
    </div>`).join('');
}

function renderChannels() {
  const entries = Object.entries(S.recs.channels);
  if (!entries.length) {
    $('r-channels').innerHTML = '<p class="muted">Nothing yet.</p>';
    return;
  }
  $('r-channels').innerHTML = entries
    .map(([key, c]) => `<div class="ch-item" data-key="${esc(key)}">
      <input data-f="name" value="${esc(c.name)}" placeholder="Name">
      <code>${esc(key)}</code>
      <input data-f="boost" type="number" step="5" value="${esc(c.boost)}">
      <button class="icon danger" data-act="del" title="Delete">✕</button>
    </div>`)
    .join('');
}

function renderProfile() {
  const p = MYTUBE_RECS.buildProfile(HISTORY, S.recs.tags, S.recs.cardTags);
  const hidden = MYTUBE_SKIP_FORMATS.filter(format => p.hiddenFormats?.[format.id]);
  const rules = [
    ...hidden.map(({ id, label }) => ({ kind: 'format', id, label })),
    ...Object.keys(p.hiddenTitles || {}).sort().map(id => ({ kind: 'title', id, label: '“' + id.slice(11) + '”' })),
    ...mytubeVisualRules(HISTORY).map(({ text }) => ({ kind: 'visual', id: mytubeVisualRule(text), label: 'Thumbnail · ' + text })),
  ];
  $('r-format-rules').hidden = !rules.length;
  const ruleList = $('r-hidden-formats');
  const signature = JSON.stringify(rules.map(rule => rule.id));
  if (ruleList.dataset.rules !== signature) {
    ruleList.dataset.rules = signature;
    ruleList.innerHTML = rules.map(({ kind, id, label }) =>
      `<div class="inline"><span>${esc(label)}</span><button type="button" data-${kind}="${esc(id)}" aria-label="Allow ${esc(label)} again">Allow again</button></div>`).join('');
  }
  MYTUBE_PREVIEW.update(S, p);
  const chans = Object.values(p.channels).sort((a, b) => b.affinity - a.affinity || b.n - a.n);
  const terms = Object.entries(p.terms).sort((a, b) => b[1].w - a[1].w).slice(0, 30);
  const regret = Object.entries(p.regret || {}).sort((a, b) => b[1].w - a[1].w).slice(0, 20);
  const fmt = (n) => n.toLocaleString('en-US');
  if (!HISTORY.length) {
    $('r-profile').innerHTML = '<p class="muted">No history yet. Watch a few videos and channels and keywords will show up here.</p>';
    return;
  }
  $('r-profile').innerHTML = `<p class="muted">Entries: ${fmt(HISTORY.length)}, channels: ${fmt(chans.length)}.</p>
    <div class="profile">
      <div><h4>Channels (affinity / opened / finish)</h4><table>
        ${chans.slice(0, 25).map((c) => `<tr><td>${esc(c.name)}</td><td class="num">${c.affinity}</td><td class="num">${c.n}</td><td class="num">${Math.round(c.completion * 100)} %</td></tr>`).join('')}
        ${chans.length > 25 ? `<tr><td class="muted" colspan="4">… and ${chans.length - 25} more</td></tr>` : ''}
      </table></div>
      <div><h4>Title keywords (weight)</h4><table>
        ${terms.map(([t, v]) => `<tr><td>${esc(v.word)}</td><td class="num">${v.w}</td></tr>`).join('')}
        ${!terms.length ? '<tr><td class="muted">Not enough finished videos yet.</td></tr>' : ''}
      </table>
      <h4 style="margin-top:14px">Words I bail on (weight)</h4><table>
        ${regret.map(([t, v]) => `<tr><td>${esc(v.word)}</td><td class="num">${v.w}</td></tr>`).join('')}
        ${!regret.length ? '<tr><td class="muted">No abandoned videos yet.</td></tr>' : ''}
      </table></div>
    </div>`;
}

// ---------- SponsorBlock ----------
const SB_CATS = [
  ['sponsor', 'Sponsor', 'Paid promotion inside the video.'],
  ['selfpromo', 'Self-promo', 'Merch, Patreon, own other videos.'],
  ['interaction', 'Subscribe reminders', '"Like and subscribe".'],
  ['intro', 'Intro', 'Opening animation, greeting without content.'],
  ['outro', 'Outro', 'Credits, goodbye.'],
  ['preview', 'Preview / recap', 'What comes next, or a recap of the previous part.'],
  ['music_offtopic', 'Non-music', 'In music videos: everything that is not music.'],
  ['filler', 'Filler', 'Off-topic jokes and chatter. Aggressive category.'],
];
const SB_MODES = [['skip', 'skip'], ['mute', 'mute'], ['mark', 'mark only'], ['off', 'off']];

function renderSponsorBlock() {
  const s = S.sponsorblock;
  $('sb-enabled').checked = s.enabled;
  $('sb-markers').checked = s.showMarkers;
  $('sb-toast').checked = s.toast;
  $('sb-server').value = s.server;
  $('sb-categories').innerHTML = SB_CATS.map(([id, label, hint]) => `<div class="inline sb-cat">
      <select data-cat="${id}">${SB_MODES.map(([v, l]) => `<option value="${v}"${s.categories[id] === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
      <span><b>${esc(label)}</b> <small class="muted">${esc(hint)}</small></span>
    </div>`).join('');
}

function bindSponsorBlock() {
  const s = () => S.sponsorblock;
  $('sb-enabled').addEventListener('change', (e) => { s().enabled = e.target.checked; save(); });
  $('sb-markers').addEventListener('change', (e) => { s().showMarkers = e.target.checked; save(); });
  $('sb-toast').addEventListener('change', (e) => { s().toast = e.target.checked; save(); });
  $('sb-server').addEventListener('input', (e) => { const v = e.target.value.trim(); if (/^https:\/\/[^/\s]+/.test(v)) { s().server = v.replace(/\/+$/, ''); save(); } });
  $('sb-categories').addEventListener('change', (e) => {
    const c = e.target.dataset.cat;
    if (!c) return;
    s().categories[c] = e.target.value;
    save();
  });
}

// ---------- updates ----------
// Asks the native host "com.mytube.pull" (tools/host.cmd, registered by tools/install.ps1)
// to run git pull, then reloads the extension if the manifest version changed.
function checkUpdates() {
  const btn = $('update');
  const msg = $('update-msg');
  const log = $('update-log');
  btn.disabled = true;
  log.hidden = true;
  msg.className = 'error';
  msg.textContent = 'Pulling…';
  chrome.runtime.sendNativeMessage('com.mytube.pull', { action: 'pull' }, (r) => {
    btn.disabled = false;
    if (chrome.runtime.lastError || !r) {
      const why = chrome.runtime.lastError ? chrome.runtime.lastError.message : 'empty reply';
      msg.textContent = `Native host unavailable (${why}). Run tools\\install.ps1 -ExtensionId ${chrome.runtime.id} on this machine.`;
      return;
    }
    if (r.output) { log.textContent = r.output; log.hidden = false; }
    const current = chrome.runtime.getManifest().version;
    if (r.code !== 0) {
      msg.textContent = 'git pull failed.';
    } else if (r.version && r.version !== current) {
      msg.className = 'error ok';
      msg.textContent = `Updated ${current} → ${r.version}, reloading…`;
      setTimeout(() => chrome.runtime.reload(), 1500);
    } else {
      msg.className = 'error ok';
      msg.textContent = `Up to date (${current}).`;
    }
  });
}

function bindUpdates() {
  $('update-version').textContent = `v${chrome.runtime.getManifest().version} · id ${chrome.runtime.id}`;
  $('update').addEventListener('click', checkUpdates);
}

// ---------- dataset ----------
function fmtDate(ts) { return ts ? new Date(ts).toLocaleString() : '—'; }

async function renderDatasetStats() {
  try {
    const s = await chrome.runtime.sendMessage({ type: 'dataset-stats' });
    if (!s || s.error) throw new Error('no stats');
    const types = Object.entries(s.byType).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t} ${n.toLocaleString('en-US')}`).join(' · ');
    $('ds-stats').textContent = `${s.events.toLocaleString('en-US')} events, ${s.videos.toLocaleString('en-US')} videos · ${fmtDate(s.oldest)} → ${fmtDate(s.newest)}` + (types ? `\n${types}` : '');
  } catch (e) {
    $('ds-stats').textContent = 'No data yet.';
  }
}

function bindDataset() {
  $('ds-enabled').checked = S.dataset.enabled;
  $('ds-enabled').addEventListener('change', (e) => { S.dataset.enabled = e.target.checked; save(); });
  $('ds-export').addEventListener('click', async () => {
    const msg = $('ds-msg');
    msg.className = 'error';
    msg.textContent = 'Exporting…';
    try {
      const d = await chrome.runtime.sendMessage({ type: 'dataset-export' });
      if (!d || d.error) throw new Error('export failed');
      const lines = [];
      for (const v of d.videos) lines.push(JSON.stringify({ kind: 'video', ...v }));
      for (const e of d.events) { const { id, ...rest } = e; lines.push(JSON.stringify({ kind: 'event', ...rest })); }
      const blob = new Blob([lines.join('\n') + '\n'], { type: 'application/x-ndjson' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'mytube-dataset-' + new Date().toISOString().slice(0, 10) + '.jsonl';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      msg.className = 'error ok';
      msg.textContent = `Exported ${d.events.length.toLocaleString('en-US')} events and ${d.videos.length.toLocaleString('en-US')} videos.`;
    } catch (e) {
      msg.textContent = 'Export failed: ' + e.message;
    }
  });
  $('ds-clear').addEventListener('click', async () => {
    const b = $('ds-clear');
    if (!b.dataset.armed) {
      b.dataset.armed = '1';
      b.textContent = 'Really clear? Click again';
      setTimeout(() => { delete b.dataset.armed; b.textContent = 'Clear dataset'; }, 4000);
      return;
    }
    delete b.dataset.armed;
    b.textContent = 'Clear dataset';
    await chrome.runtime.sendMessage({ type: 'dataset-clear' });
    renderDatasetStats();
  });
  renderDatasetStats();
}

function loadHistoryForProfile() {
  chrome.storage.local.get('history', (d) => {
    HISTORY = Array.isArray(d && d.history) ? d.history : [];
    renderProfile();
  });
}

// The helper lists registrations on this computer without making model requests.
let aiProfiles = [], aiProfilesLoaded = false, profileListRequest = 0;
let pauseRequest = 0, pauseTimer = 0;
async function showAiPause(profile) {
  const index = ++pauseRequest;
  clearTimeout(pauseTimer);
  const row = $('r-ai-limit');
  if (row.dataset.profile !== profile) row.hidden = true;
  const pause = await mytubeProfilePause(profile);
  if (index !== pauseRequest) return;
  row.dataset.profile = profile;
  const remaining = Number(pause?.retryAt) - Date.now();
  row.hidden = !(remaining > 0);
  if (row.hidden) return;
  const until = new Intl.DateTimeFormat('en', {dateStyle:'medium', timeStyle:'short'}).format(pause.retryAt);
  row.textContent = (pause.code === 'rate' ? 'ChatGPT is rate-limiting requests for ' : 'MyTube usage limit reached for ') + profile + '. Next eligible retry: ' + until + '.';
  pauseTimer = setTimeout(() => showAiPause(profile), Math.min(remaining + 1, 2147483647));
}

function renderAiProfiles(selected) {
  const picker = $('r-ai-profile');
  const names = [...new Set([selected, ...aiProfiles])];
  picker.replaceChildren(...names.map(name => new Option(name, name)));
  picker.value = selected;
  showAiPause(selected);
}

async function refreshAiProfiles() {
  const request = ++profileListRequest;
  aiProfilesLoaded = true;
  try {
    const result = await chrome.runtime.sendMessage({type:'mytube-ai-profiles'});
    if (!result?.ok || !Array.isArray(result.profiles)) throw new Error();
    if (request !== profileListRequest) return;
    aiProfiles = result.profiles.filter(name => typeof name === 'string' && MYTUBE_AI_PROFILE.test(name));
    renderAiProfiles(S.recs.ai.profile);
  } catch {
    if (request === profileListRequest) {
      aiProfilesLoaded = false;
      if (!$('r-ai-message').textContent) $('r-ai-message').textContent = 'Could not load saved accounts. Check the local MyTube helper.';
    }
  }
}

function bindAi() {
  const profile = $('r-ai-profile');
  const status = $('r-ai-message');
  const addForm = $('r-ai-add-form');
  const newName = $('r-ai-new-name');
  const controls = [profile, newName, ...['add','connect','cancel','login','status','logout'].map(id => $('r-ai-' + id))];
  chrome.storage.onChanged.addListener((changes, area) => {
    const storedProfile = area === 'local' && changes.settings?.newValue?.recs?.ai?.profile;
    if (storedProfile && MYTUBE_AI_PROFILE.test(storedProfile) && S.recs.ai.profile !== storedProfile) {
      S.recs.ai.profile = storedProfile;
      renderAiProfiles(storedProfile);
      status.textContent = '';
    }
    const name = S.recs.ai.profile;
    if (['session','local'].includes(area) && changes['mytubeAiPause:' + name]) showAiPause(name);
  });
  function showAdd(open) {
    addForm.hidden = !open;
    $('r-ai-add').setAttribute('aria-expanded', String(open));
    if (open) {
      let n = 2;
      while (aiProfiles.includes('account-' + n) || S.recs.ai.profile === 'account-' + n) n++;
      newName.value = 'account-' + n;
      newName.focus();
      newName.select();
    } else $('r-ai-add').focus();
  }
  $('r-ai-add').addEventListener('click', () => showAdd(addForm.hidden));
  $('r-ai-cancel').addEventListener('click', () => showAdd(false));
  addForm.addEventListener('submit', event => {
    event.preventDefault();
    const name = newName.value.trim();
    if (!MYTUBE_AI_PROFILE.test(name)) return;
    if (aiProfiles.includes(name) || name === S.recs.ai.profile) {
      status.textContent = 'That name is already in the account picker. Choose another name.';
      newName.focus();
      return;
    }
    act('login', name);
  });
  profile.addEventListener('change', () => {
    const name = profile.value;
    profile.value = S.recs.ai.profile;
    act('status', name);
  });
  $('r-ai-enabled').addEventListener('change', (e) => {
    S.recs.ai.enabled = e.target.checked;
    save(true);
  });
  $('r-ai-visual').addEventListener('change', e => {
    S.recs.ai.visualEnabled = e.target.checked;
    save(true);
  });
  $('r-ai-scenario').addEventListener('input', (e) => { S.recs.ai.scenario = e.target.value; save(); });
  $('r-ai-minutes').addEventListener('change', (e) => {
    const minutes = Math.max(0, Math.min(1440, Math.round(e.target.valueAsNumber || 0)));
    e.target.value = minutes;
    S.recs.ai.minutes = minutes;
    save(true);
  });
  for (const action of ['login','status','logout']) {
    $('r-ai-' + action).addEventListener('click', () => act(action, S.recs.ai.profile));
  }
  async function act(action, name) {
    if (profile.disabled) return;
    const switching = name !== S.recs.ai.profile;
    status.textContent = action === 'login' ? 'Complete sign-in in your browser…' : action === 'logout' ? 'Signing out of ' + name + '…' : 'Checking ' + name + '…';
    const locked = action === 'logout' ? [...controls, $('r-ai-enabled'), $('r-ai-visual')] : controls;
    for (const control of locked) control.disabled = true;
    try {
      if (action === 'logout' && (S.recs.ai.enabled || S.recs.ai.visualEnabled)) {
        S.recs.ai.enabled = false;
        S.recs.ai.visualEnabled = false;
        $('r-ai-enabled').checked = false;
        $('r-ai-visual').checked = false;
        await save(true);
      }
      let result = await chrome.runtime.sendMessage({ type: 'mytube-ai-' + action, profile: name });
      if (switching && action === 'status' && ['auth','expired'].includes(result?.code)) {
        status.textContent = 'Complete sign-in to ' + name + ' in your browser…';
        result = await chrome.runtime.sendMessage({type:'mytube-ai-login', profile:name});
      }
      if (action === 'logout' && result?.code === 'revocation') await refreshAiProfiles();
      if (!result || !result.ok) throw new Error(result && result.error || 'The local MyTube helper did not respond.');
      if (switching) {
        S.recs.ai.profile = name;
        await save(true);
      }
      if (action === 'login' && !addForm.hidden) showAdd(false);
      renderAiProfiles(S.recs.ai.profile);
      status.textContent = action === 'logout' ? 'Signed out of ' + name + '.' : 'Signed in to ' + name + (result.email ? ' (' + result.email + ')' : '') + '.';
      if (action !== 'status') await refreshAiProfiles();
    } catch (err) {
      status.textContent = (err.message || 'Connection failed.') + (switching ? ' Active account: ' + S.recs.ai.profile + '.' : '');
    } finally {
      for (const control of locked) control.disabled = false;
      if (action === 'login' && addForm.hidden && switching) profile.focus();
    }
  }
}

function updateClipControl() {
  const focused = S.recs.filterMode === 'focused';
  $('r-reduce-clips').disabled = !focused;
  $('r-reduce-clips').closest('label').classList.toggle('dim', !focused);
  $('r-clips-hint').textContent = focused ? 'Filter short scenes, podcast excerpts, gameplay highlights and low-view fan edits from unfamiliar channels.' : 'Select Focused to apply this filter on Home.';
}

function bindRecs() {
  $('filter-mode').addEventListener('change', e => {
    S.recs.filterMode = e.target.value;
    updateClipControl();
    save(true);
  });
  $('r-reduce-clips').addEventListener('change', e => { S.recs.reduceClips = e.target.checked; save(true); });
  const r = () => S.recs;
  $('r-enabled').addEventListener('change', (e) => { r().enabled = e.target.checked; save(); });
  $('r-sort').addEventListener('change', (e) => { r().sort = e.target.checked; save(); });
  $('r-score').addEventListener('change', (e) => { r().showScore = e.target.checked; save(); });
  $('r-learn').addEventListener('change', (e) => { r().learn.enabled = e.target.checked; save(); });
  $('r-perch').addEventListener('input', (e) => { if (e.target.value !== '') { r().perChannel = Math.max(0, Math.round(Number(e.target.value))); save(); } });
  $('r-explore').addEventListener('input', (e) => { if (e.target.value !== '') { r().explore = Math.min(100, Math.max(0, Math.round(Number(e.target.value)))); save(); } });
  $('r-hide').addEventListener('input', (e) => { if (e.target.value !== '') { r().hideBelow = Number(e.target.value); save(); } });
  $('r-dim').addEventListener('input', (e) => { if (e.target.value !== '') { r().dimBelow = Number(e.target.value); save(); } });
  $('r-pages').addEventListener('change', (e) => {
    const p = e.target.dataset.page;
    if (!p) return;
    r().pages[p] = e.target.checked;
    save();
  });
  $('r-only').addEventListener('change', (e) => {
    const p = e.target.dataset.only;
    if (!p) return;
    r().onlyPositive[p] = e.target.checked;
    save();
  });
  $('r-chip').addEventListener('change', (e) => { r().hiddenChip = e.target.checked; save(); });
  $('r-feedback').addEventListener('change', (e) => { r().feedback = e.target.checked; save(); });
  $('r-tagbar').addEventListener('change', (e) => { r().tagBar = e.target.checked; save(); });
  bindTagList({ list: 'r-tags', label: 'r-tag-label', weight: 'r-tag-weight', words: 'r-tag-words', add: 'r-tag-add' }, () => r().tags);
  bindTagList({ list: 'r-cardtags', label: 'r-cardtag-label', weight: 'r-cardtag-weight', words: 'r-cardtag-words', add: 'r-cardtag-add' }, () => r().cardTags);
  const listOf = (el) => el.value.split(/\r?\n|,/).map((w) => w.trim()).filter(Boolean);
  $('r-interests').addEventListener('input', (e) => { r().interests = listOf(e.target); save(); });
  $('r-avoid').addEventListener('input', (e) => { r().avoid = listOf(e.target); save(); });
  $('r-bait').addEventListener('input', (e) => { r().baitWords = listOf(e.target); save(); });

  $('r-rule-add').addEventListener('click', () => {
    r().rules.push({ enabled: true, name: 'New rule', score: -20, when: [{ key: 'title', op: 'contains', value: '' }] });
    save();
    renderRecsRules();
  });

  $('r-rules').addEventListener('input', (e) => {
    const ruleEl = e.target.closest('.rule');
    if (!ruleEl) return;
    const rule = r().rules[+ruleEl.dataset.r];
    const condEl = e.target.closest('.cond');
    if (condEl) {
      const w = rule.when[+condEl.dataset.c];
      if (e.target.classList.contains('key')) {
        w.key = e.target.value;
        const k = RKEY_BY[w.key];
        w.value = defaultCondValue(k);
        w.op = opsFor(k)[0];
        save();
        renderRecsRules();
        return;
      }
      if (e.target.classList.contains('op')) w.op = e.target.value;
      if (e.target.classList.contains('val')) {
        const k = RKEY_BY[w.key];
        w.value = k && k.t === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value;
      }
      save();
      return;
    }
    if (e.target.classList.contains('r-enabled')) { rule.enabled = e.target.checked; ruleEl.classList.toggle('off', !rule.enabled); }
    else if (e.target.classList.contains('name')) rule.name = e.target.value;
    else if (e.target.classList.contains('r-score')) { if (e.target.value !== '') rule.score = Number(e.target.value); }
    save();
  });

  $('r-rules').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const ruleEl = btn.closest('.rule');
    const i = +ruleEl.dataset.r;
    const rules = r().rules;
    const act = btn.dataset.act;
    if (act === 'del') rules.splice(i, 1);
    else if (act === 'up' && i > 0) [rules[i - 1], rules[i]] = [rules[i], rules[i - 1]];
    else if (act === 'down' && i < rules.length - 1) [rules[i + 1], rules[i]] = [rules[i], rules[i + 1]];
    else if (act === 'addcond') rules[i].when.push({ key: 'title', op: 'contains', value: '' });
    else if (act === 'delcond') rules[i].when.splice(+btn.closest('.cond').dataset.c, 1);
    save();
    renderRecsRules();
  });

  // channels
  $('r-channels').addEventListener('input', (e) => {
    const row = e.target.closest('.ch-item');
    if (!row) return;
    const c = r().channels[row.dataset.key];
    if (!c) return;
    const f = e.target.dataset.f;
    if (f === 'name') c.name = e.target.value;
    else if (f === 'boost' && e.target.value !== '') c.boost = Number(e.target.value);
    save();
  });
  $('r-channels').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act="del"]');
    if (!btn) return;
    delete r().channels[btn.closest('.ch-item').dataset.key];
    save();
    renderChannels();
  });
  $('r-ch-add').addEventListener('click', () => {
    const n = MYTUBE_RECS.normalizeChannelInput($('r-ch-name').value);
    if (!n) return;
    const boost = Number($('r-ch-boost').value) || 0;
    r().channels[n.key] = { name: n.name, boost };
    $('r-ch-name').value = '';
    save();
    renderChannels();
  });

  // history
  $('r-hidden-formats').addEventListener('click', async event => {
    const button = event.target.closest('button[data-format], button[data-title], button[data-visual]');
    if (!button) return;
    const rule = button.dataset.format || button.dataset.title || button.dataset.visual;
    button.disabled = true;
    const status = $('r-format-status');
    try {
      const result = await chrome.runtime.sendMessage({ type: 'remove-preview-rule', rule });
      if (!result?.ok) throw new Error();
      status.textContent = 'Preview rule removed.';
    } catch {
      status.textContent = 'Could not remove the rule. Try again.';
    } finally { button.disabled = false; }
  });
  $('r-hist-export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(HISTORY, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'mytube-history-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $('r-hist-clear').addEventListener('click', async () => {
    const b = $('r-hist-clear');
    if (!b.dataset.armed) {
      b.dataset.armed = '1';
      b.textContent = 'Really clear? Click again';
      setTimeout(() => { delete b.dataset.armed; b.textContent = 'Clear history'; }, 4000);
      return;
    }
    delete b.dataset.armed;
    b.textContent = 'Clear history';
    const result = await chrome.runtime.sendMessage({ type: 'history-clear' });
    if (!result?.ok) return;
    HISTORY = [];
    renderProfile();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.history) {
      HISTORY = Array.isArray(changes.history.newValue) ? changes.history.newValue : [];
      renderProfile();
    }
  });
}

// Editable tag list (watch tags and card reasons share the editor).
function bindTagList(ids, getList) {
  $(ids.list).addEventListener('input', (e) => {
    const row = e.target.closest('.tag-item');
    if (!row) return;
    const t = getList()[+row.dataset.i];
    const f = e.target.dataset.f;
    if (f === 'label') t.label = e.target.value;
    else if (f === 'weight') t.weight = Number(e.target.value);
    else if (f === 'words') t.words = e.target.checked;
    save();
  });
  $(ids.list).addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const row = btn.closest('.tag-item');
    const i = Number(row.dataset.i);
    const tags = getList();
    if (btn.dataset.act === 'del') tags.splice(i, 1);
    else {
      const neighbor = btn.dataset.act === 'up' ? row.previousElementSibling : row.nextElementSibling;
      if (!neighbor) return;
      const j = Number(neighbor.dataset.i);
      [tags[i], tags[j]] = [tags[j], tags[i]];
    }
    save();
    renderTags();
  });
  $(ids.add).addEventListener('click', () => {
    const label = $(ids.label).value.trim();
    if (!label) return;
    let id = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'tag';
    while (getList().some((t) => t.id === id) || (ids.list === 'r-cardtags' && mytubeFixedSkipReason(id))) id += '2';
    getList().push({ id, label: label.slice(0, 32), weight: Number($(ids.weight).value), words: $(ids.words).checked });
    $(ids.label).value = '';
    save();
    renderTags();
  });
}

// ---------- sync ----------
function syncMsg(text, ok) {
  const el = $('sync-msg');
  el.textContent = text;
  el.className = ok ? 'error ok' : 'error';
}

async function renderSyncState() {
  const d = await chrome.storage.local.get(['syncToken', 'syncStatus']);
  const st = d.syncStatus || {};
  const y = S.sync;
  $('sync-settings').checked = y.includeSettings;
  $('sync-interval').value = y.intervalMinutes;
  $('sync-token').placeholder = d.syncToken ? 'Token saved · paste a new one to replace' : 'GitHub token';
  $('sync-now').disabled = !y.enabled;
  $('sync-disconnect').disabled = !y.enabled && !d.syncToken;
  let text = y.enabled ? `Connected · gist ${y.gistId.slice(0, 8)}…` : 'Not connected.';
  if (y.enabled && st.at) text += ` · last sync ${new Date(st.at).toLocaleTimeString()}${st.pushed ? ', pushed' : ''}${st.pulled ? ', pulled' : ''}${st.entries ? ` · ${st.entries} entries` : ''}`;
  $('sync-state').textContent = text;
  if (st.error) syncMsg(st.error, false);
}

function bindSync() {
  $('sync-connect').addEventListener('click', async () => {
    const token = $('sync-token').value.trim();
    if (!token) { syncMsg('Paste a token first.', false); return; }
    $('sync-connect').disabled = true;
    syncMsg('Connecting…', true);
    const r = await chrome.runtime.sendMessage({ type: 'sync-connect', token });
    $('sync-connect').disabled = false;
    $('sync-token').value = '';
    if (!r || r.error) { syncMsg('Connect failed: ' + (r ? r.error : 'no reply'), false); return; }
    S = await mytubeLoad();
    syncMsg(r.pulled ? 'Connected and merged with the other machine.' : 'Connected.', true);
    renderAll();
    renderSyncState();
  });
  $('sync-now').addEventListener('click', async () => {
    $('sync-now').disabled = true;
    syncMsg('Syncing…', true);
    const r = await chrome.runtime.sendMessage({ type: 'sync-now' });
    $('sync-now').disabled = false;
    if (!r || !r.ok) { syncMsg('Sync failed: ' + (r ? r.error : 'no reply'), false); return; }
    syncMsg(`Done${r.pulled ? ', pulled changes' : ''}${r.pushed ? ', pushed changes' : ''}.`, true);
    renderSyncState();
  });
  $('sync-disconnect').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'sync-disconnect' });
    S = await mytubeLoad();
    syncMsg('Disconnected. The gist stays in your GitHub account; delete it there if you want.', true);
    renderSyncState();
  });
  $('sync-settings').addEventListener('change', (e) => { S.sync.includeSettings = e.target.checked; save(); });
  $('sync-interval').addEventListener('input', (e) => { if (Number(e.target.value) >= 1) { S.sync.intervalMinutes = Math.round(Number(e.target.value)); save(); } });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.syncStatus) renderSyncState();
    // settings written by the sync (or another window): reload them, our copy is stale
    if (changes.settings && changes.settings.newValue && changes.settings.newValue.savedAt !== S.savedAt) {
      S = mytubeMerge(changes.settings.newValue);
      renderAll();
      MYTUBE_PREVIEW.update(S);
      renderSyncState();
    }
  });
  renderSyncState();
}

function renderQualityStatic() {
  const q = S.quality;
  $('q-enabled').checked = q.enabled;
  $('q-resize').checked = q.reapplyOnResize;
  $('q-manual').checked = q.respectManual;
  $('q-fallback').innerHTML = QUALITY_OPTIONS.map(([v, l]) => `<option value="${v}"${v === q.fallback ? ' selected' : ''}>${esc(l)}</option>`).join('');
  $('probe-enabled').checked = q.probe.enabled;
  $('probe-url').value = q.probe.url;
  $('probe-ttl').value = q.probe.ttlMinutes;
  $('keys-table').innerHTML = KEYS.map((k) => `<tr><td>${k.k}</td><td>${esc(k.l)}</td></tr>`).join('');
}

// ---------- render all ----------
function renderAll() {
  $('enabled').checked = S.enabled;
  $('grayscale').checked = S.toggles.grayscale;
  $('grayscale').disabled = !S.enabled;
  renderGroups();
  renderCustom();
  renderQualityStatic();
  renderRules();
  renderRecsStatic();
  renderRecsRules();
  renderChannels();
  renderSponsorBlock();
  if (document.body.hasAttribute('data-routed')) showSection();
}

// ---------- events ----------
function bind() {
  $('enabled').addEventListener('change', (e) => {
    S.enabled = e.target.checked;
    $('grayscale').disabled = !S.enabled;
    save(true);
  });
  $('grayscale').addEventListener('change', (e) => { S.toggles.grayscale = e.target.checked; save(true); });

  $('groups').addEventListener('change', (e) => {
    const id = e.target.dataset.toggle;
    if (!id) return;
    S.toggles[id] = e.target.checked;
    save();
    renderGroups(); // refresh dependent toggles
    showSection();
    $('groups').querySelector(`[data-toggle="${id}"]`)?.focus({preventScroll:true});
  });

  // custom elements
  $('custom-list').addEventListener('input', (e) => {
    const row = e.target.closest('.custom-item');
    if (!row) return;
    const c = S.custom[+row.dataset.i];
    const f = e.target.dataset.f;
    if (f === 'enabled') c.enabled = e.target.checked;
    else if (f === 'label') c.label = e.target.value;
    else if (f === 'selector') {
      c.selector = e.target.value.trim();
      e.target.style.borderColor = selectorOk(c.selector) ? '' : '#ff4d4d';
    }
    save();
  });
  $('custom-list').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act="del"]');
    if (!btn) return;
    S.custom.splice(+btn.closest('.custom-item').dataset.i, 1);
    save();
    renderCustom();
  });
  $('custom-add').addEventListener('click', () => {
    const sel = $('custom-selector').value.trim();
    const err = $('custom-error');
    if (!sel) { err.textContent = 'Enter a selector.'; return; }
    if (!selectorOk(sel)) { err.textContent = 'Invalid selector syntax.'; return; }
    err.textContent = '';
    S.custom.push({ id: mytubeId(), label: $('custom-label').value.trim() || sel, selector: sel, enabled: true });
    $('custom-label').value = '';
    $('custom-selector').value = '';
    save();
    renderCustom();
  });

  // quality — plain fields
  $('q-enabled').addEventListener('change', (e) => { S.quality.enabled = e.target.checked; save(); });
  $('q-resize').addEventListener('change', (e) => { S.quality.reapplyOnResize = e.target.checked; save(); });
  $('q-manual').addEventListener('change', (e) => { S.quality.respectManual = e.target.checked; save(); });
  $('q-fallback').addEventListener('change', (e) => { S.quality.fallback = e.target.value; save(); });
  $('probe-enabled').addEventListener('change', (e) => { S.quality.probe.enabled = e.target.checked; save(); });
  $('probe-url').addEventListener('input', (e) => { S.quality.probe.url = e.target.value.trim(); save(); });
  $('probe-ttl').addEventListener('input', (e) => { const v = Number(e.target.value); if (v > 0) { S.quality.probe.ttlMinutes = v; save(); } });

  // rules
  $('rule-add').addEventListener('click', () => {
    S.quality.rules.push({ enabled: true, name: 'New rule', quality: 'hd1080', when: [{ key: 'playerHeight', op: '<', value: 500 }] });
    save();
    renderRules();
  });

  $('rules').addEventListener('input', (e) => {
    const ruleEl = e.target.closest('.rule');
    if (!ruleEl) return;
    const r = S.quality.rules[+ruleEl.dataset.r];
    const condEl = e.target.closest('.cond');
    if (condEl) {
      const w = r.when[+condEl.dataset.c];
      if (e.target.classList.contains('key')) {
        w.key = e.target.value;
        const k = KEY_BY[w.key];
        w.value = defaultCondValue(k);
        w.op = opsFor(k)[0];
        save();
        renderRules();
        return;
      }
      if (e.target.classList.contains('op')) w.op = e.target.value;
      if (e.target.classList.contains('val')) {
        const k = KEY_BY[w.key];
        w.value = k && k.t === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value;
      }
      save();
      return;
    }
    if (e.target.classList.contains('r-enabled')) { r.enabled = e.target.checked; ruleEl.classList.toggle('off', !r.enabled); }
    else if (e.target.classList.contains('name')) r.name = e.target.value;
    else if (e.target.classList.contains('r-quality')) r.quality = e.target.value;
    save();
  });

  $('rules').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const ruleEl = btn.closest('.rule');
    const i = +ruleEl.dataset.r;
    const rules = S.quality.rules;
    const act = btn.dataset.act;
    if (act === 'del') rules.splice(i, 1);
    else if (act === 'up' && i > 0) [rules[i - 1], rules[i]] = [rules[i], rules[i - 1]];
    else if (act === 'down' && i < rules.length - 1) [rules[i + 1], rules[i]] = [rules[i], rules[i + 1]];
    else if (act === 'addcond') rules[i].when.push({ key: 'playerHeight', op: '<', value: 500 });
    else if (act === 'delcond') rules[i].when.splice(+btn.closest('.cond').dataset.c, 1);
    save();
    renderRules();
  });

  // export / import
  $('export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'mytube-settings-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $('copy').addEventListener('click', async () => {
    await navigator.clipboard.writeText(JSON.stringify(S, null, 2));
    ioMsg('Copied to clipboard.', true);
  });
  $('import').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const obj = JSON.parse(await file.text());
      if (!obj || typeof obj !== 'object' || !obj.toggles) throw new Error('Not a MyTube settings file.');
      const imported = mytubeMerge(obj);
      imported.recs.ai.enabled = S.recs.ai.enabled;
      imported.recs.ai.visualEnabled = S.recs.ai.visualEnabled;
      imported.recs.ai.profile = S.recs.ai.profile;
      S = imported;
      await save(true);
      renderAll();
      ioMsg('Imported.', true);
    } catch (err) {
      ioMsg('Import error: ' + err.message, false);
    }
  });
  $('reset').addEventListener('click', async () => {
    if (!$('reset').dataset.armed) {
      $('reset').dataset.armed = '1';
      $('reset').textContent = 'Really reset? Click again';
      setTimeout(() => { delete $('reset').dataset.armed; $('reset').textContent = 'Reset to defaults'; }, 4000);
      return;
    }
    delete $('reset').dataset.armed;
    $('reset').textContent = 'Reset to defaults';
    S = mytubeDefaults();
    await save(true);
    renderAll();
    ioMsg('Reset.', true);
  });
}

function ioMsg(text, ok) {
  const el = $('io-msg');
  el.textContent = text;
  el.className = ok ? 'error ok' : 'error';
}

async function init() {
  S = await mytubeLoad();
  renderAll();
  bind();
  bindRecs();
  bindAi();
  bindSponsorBlock();
  bindUpdates();
  bindDataset();
  bindSync();
  $('nav-version').textContent = 'v' + chrome.runtime.getManifest().version;
  bindPreview();
  loadHistoryForProfile();
}
init();
