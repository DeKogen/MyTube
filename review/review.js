const $ = id => document.getElementById(id);
const formatTime = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' });
const rows = new Map();
let entries = [], reviewHistory = [], profile = 'default', filter = 'all';

function text(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function entryKey(e) {
  return JSON.stringify([e.profile || '', e.id, e.type || 'visual', e.rule || '', e.thumbnail || '', e.sampleKey || '']);
}

function cover(row) {
  row.imageRequest++;
  row.preview.querySelector('img')?.remove();
  row.preview.querySelector('.current-image').hidden = true;
  row.toggle.setAttribute('aria-pressed', 'false');
  row.toggle.disabled = !row.hasImage;
  row.toggle.textContent = row.hasImage ? (row.sampleKey ? 'Show thumbnail' : 'Show current thumbnail') : 'Thumbnail unavailable';
}

async function toggleImage(row) {
  if (row.toggle.getAttribute('aria-pressed') === 'true') { cover(row); return; }
  const request = ++row.imageRequest;
  row.toggle.disabled = true;
  try {
    let src = '', saved = false;
    if (row.sampleKey) {
      const key = 'mytubeVisualSample:' + row.sampleKey;
      const stored = (await chrome.storage.local.get(key))[key];
      if (stored?.digest === row.sampleKey && typeof stored.image === 'string' && stored.image.startsWith('data:image/jpeg;base64,')) {
        src = stored.image; saved = true;
      }
    }
    if (!src && row.entry.thumbnail?.startsWith('mytube-frame:')) {
      const frame = await chrome.runtime.sendMessage({type:'mytube-replay-frame', id:row.entry.id, key:row.entry.thumbnail});
      if (frame?.key === row.entry.thumbnail) { src = frame.image; saved = true; }
    }
    if (!src) src = mytubeThumbnailUrl(row.entry.thumbnail, row.entry.id);
    if (!src) throw new Error();
    const img = new Image();
    img.alt = saved ? 'Thumbnail reviewed by MyTube' : 'Current YouTube thumbnail';
    img.referrerPolicy = 'no-referrer';
    img.src = src;
    await img.decode();
    if (row.imageRequest !== request || !row.node.isConnected) return;
    row.preview.prepend(img);
    row.preview.querySelector('.current-image').hidden = saved;
    row.toggle.setAttribute('aria-pressed', 'true');
    row.toggle.textContent = 'Cover thumbnail';
    row.toggle.disabled = false;
  } catch {
    if (row.imageRequest === request) {
      row.toggle.textContent = 'Thumbnail unavailable';
      row.toggle.disabled = true;
    }
  }
}

async function correct(row, mode) {
  if (row.busy) return;
  const e = row.entry;
  const before = row.correction;
  const request = { type: 'mytube-review-correct', id: e.id, thumbnail: e.thumbnail, rule: e.rule,
    sampleKey: e.sampleKey, profile: e.profile || '', mode, expectedAt: before?.at || 0 };
  if (mode === 'similar') request.note = row.input.value.trim();
  row.busy = true;
  updateActions(row);
  try {
    const result = await chrome.runtime.sendMessage(request);
    if (!result?.ok) throw new Error(result?.error || 'Could not save this change. Try again.');
    if (mode === 'similar') row.details.open = false;
    await load();
    text($('notice'), mode === 'undo' ? 'Correction undone.' : mode === 'similar'
      ? 'This image is now an allowed example for this rule.' : 'This video is now allowed by this rule.');
  } catch (error) {
    await load();
    text($('notice'), error.message || 'Could not save this change. Try again.');
  } finally {
    row.busy = false;
    updateActions(row);
    if (!row.node.isConnected) $('filters').querySelector('[aria-pressed="true"]').focus({preventScroll:true});
    else if (document.activeElement === document.body) {
      const next = row.undo.hidden ? row.video : row.undo;
      if (!next.hidden) next.focus({preventScroll:true});
    }
  }
}

function createRow(entry) {
  const node = $('entry').content.firstElementChild.cloneNode(true);
  const row = { node, entry, busy: false, imageRequest: 0 };
  for (const [key, selector] of Object.entries({ preview: '.preview', toggle: '.image-toggle',
    video: '.allow-video', similar: '.allow-similar', undo: '.undo', actions: '.actions',
    state: '.state', details: '.context', input: 'input', save: '[type="submit"]' })) {
    row[key] = node.querySelector(selector);
  }
  row.sampleKey = /^[a-f0-9]{64}$/.test(entry.sampleKey || '') ? entry.sampleKey : '';
  row.hasImage = !!(row.sampleKey || mytubeThumbnailKey(entry.thumbnail, entry.id));
  row.preview.hidden = !row.hasImage && entry.type === 'feed';
  cover(row);
  row.toggle.addEventListener('click', () => toggleImage(row));
  row.video.addEventListener('click', () => correct(row, 'video'));
  row.similar.addEventListener('click', () => correct(row, 'similar'));
  row.undo.addEventListener('click', () => correct(row, 'undo'));
  row.details.querySelector('form').addEventListener('submit', event => {
    event.preventDefault(); correct(row, 'similar');
  });
  const watch = node.querySelector('.watch');
  watch.href = 'https://www.youtube.com/watch?v=' + entry.id;
  watch.title = 'Open on YouTube';
  return row;
}

function updateActions(row) {
  const mode = row.correction?.mode;
  const corrected = mode === 'video' || mode === 'similar';
  row.video.hidden = !row.activeRule || corrected;
  row.similar.hidden = !row.activeRule || mode === 'similar';
  row.undo.hidden = !corrected;
  row.actions.hidden = row.video.hidden && row.similar.hidden && row.undo.hidden;
  row.details.hidden = !row.activeRule || mode !== 'similar';
  for (const button of [row.video, row.similar, row.undo, row.save]) button.disabled = row.busy;
  text(row.details.querySelector('summary'), row.savedNote ? 'Edit context · ' + row.savedNote : 'Add context');
  row.state.classList.toggle('allowed', corrected);
  text(row.state, corrected ? (mode === 'similar' ? 'Allowed example' : 'Video allowed')
    : row.entry.type === 'feed' ? 'Feed filter' : row.activeRule ? 'Thumbnail match' : 'Past thumbnail match');
}

function updateRow(row, entry, correction, activeRules) {
  row.entry = entry; row.correction = correction;
  const visual = entry.type !== 'feed';
  row.activeRule = visual && activeRules.has(entry.rule);
  const note = correction?.mode === 'similar' ? correction.note || '' : '';
  if (note !== row.savedNote) { row.savedNote = note; row.input.value = note; }
  updateActions(row);
  const title = entry.title || 'YouTube video ' + entry.id;
  text(row.node.querySelector('.watch'), title);
  const channel = row.node.querySelector('.channel');
  text(channel, entry.channel || ''); channel.hidden = !entry.channel;
  const time = row.node.querySelector('time');
  const date = new Date(entry.at || 0);
  time.hidden = !entry.at || !Number.isFinite(date.getTime());
  if (!time.hidden) {
    time.dateTime = date.toISOString();
    text(time, formatTime.format(date));
  }
  text(row.node.querySelector('.observation dt'), entry.exceptionOnly ? 'Review history' : visual ? 'What matched' : 'Why hidden');
  text(row.node.querySelector('.observation dd'), entry.exceptionOnly
    ? 'Saved exception. The original decision is no longer in recent history.'
    : entry.reason || (visual ? 'This older decision saved only the rule.' : entry.rule || 'The original filter reason was not recorded.'));
  const rule = row.node.querySelector('.rule');
  rule.hidden = !visual || !entry.rule;
  text(rule.querySelector('dd'), entry.rule || '');
}

function render() {
  const activeRules = new Set(mytubeVisualRules(reviewHistory).map(item => item.text));
  const byVideo = new Map(reviewHistory.map(item => [item?.id, item]));
  const ordered = entries.filter(e => e && /^[\w-]{11}$/.test(e.id) && (!e.profile || e.profile === profile));
  const reviewed = new Set(ordered.filter(e => e.type !== 'feed').map(e => JSON.stringify([e.id, e.rule])));
  for (const h of reviewHistory) {
    if (!/^[\w-]{11}$/.test(h?.id || '') || !Array.isArray(h.visualCorrections)) continue;
    for (const c of h.visualCorrections) {
      if (!c?.rule || (c.mode !== 'video' && c.mode !== 'similar') || reviewed.has(JSON.stringify([h.id, c.rule]))) continue;
      ordered.push({ type: 'visual', exceptionOnly: true, id: h.id, title: h.title, channel: h.author, at: c.at,
        profile, thumbnail: c.thumbnail || '', sampleKey: c.sampleKey, rule: c.rule });
    }
  }
  ordered.sort((a, b) => (b.at || 0) - (a.at || 0));
  const counts = { all: 0, visual: 0, allowed: 0 };
  const visible = new Set();
  const list = $('list');
  let next = list.firstElementChild;
  for (const e of ordered) {
    const visual = e.type !== 'feed';
    const correction = visual ? mytubeVisualCorrection([byVideo.get(e.id)], e.id, e.rule) : null;
    const allowed = correction?.mode === 'video' || correction?.mode === 'similar';
    if (!e.exceptionOnly) { counts.all++; if (visual) counts.visual++; }
    if (allowed) counts.allowed++;
    if (e.exceptionOnly && filter !== 'allowed') continue;
    if ((filter === 'visual' && !visual) || (filter === 'allowed' && !allowed)) continue;
    const key = entryKey(e);
    if (visible.has(key)) continue;
    visible.add(key);
    let row = rows.get(key);
    if (!row) { row = createRow(e); rows.set(key, row); }
    updateRow(row, e, correction, activeRules);
    if (row.node !== next) list.insertBefore(row.node, next);
    next = row.node.nextElementSibling;
  }
  for (const [key, row] of rows) {
    if (!visible.has(key)) { row.imageRequest++; row.node.remove(); rows.delete(key); }
  }
  for (const button of $('filters').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.filter === filter));
    text(button.querySelector('span'), String(counts[button.dataset.filter]));
  }
  const empty = $('empty');
  empty.hidden = visible.size > 0;
  if (!empty.hidden) text(empty, filter === 'allowed' ? 'No corrections yet. Allow a video or similar thumbnails from its review.'
    : filter === 'visual' ? 'No thumbnail matches recorded for this profile yet.' : 'No hidden videos recorded for this profile yet.');
}

let requestId = 0;
async function load() {
  const current = ++requestId;
  const data = await chrome.storage.local.get(['mytubeHiddenReview', 'history', 'settings']);
  if (current !== requestId) return;
  entries = Array.isArray(data.mytubeHiddenReview) ? data.mytubeHiddenReview : [];
  reviewHistory = Array.isArray(data.history) ? data.history : [];
  profile = mytubeMerge(data.settings).recs.ai.profile;
  render();
}

$('settings').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('filters').addEventListener('click', event => {
  const button = event.target.closest('button[data-filter]');
  if (!button) return;
  filter = button.dataset.filter;
  render();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.mytubeHiddenReview || changes.history || changes.settings)) load();
});
load().catch(() => text($('notice'), 'Could not read your review history. Reload this page to try again.'));
chrome.runtime.sendMessage({ type: 'mytube-review-init' }).catch(() => {});
