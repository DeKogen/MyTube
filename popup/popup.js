const QUALITY_LABEL = {
  auto:'Auto', manual:'Manual', tiny:'144p', small:'240p', medium:'360p', large:'480p',
  hd720:'720p', hd1080:'1080p', hd1440:'1440p', hd2160:'2160p', hd2880:'2880p', highres:'4320p',
};

const $ = id => document.getElementById(id);
let settings;
let tab;
let url;
let report;
let statusRequest = 0;
let writes = Promise.resolve();
let refreshTimer;
let pauseTimer;
let pauseRequest = 0;

async function refreshAiPause() {
  const n = ++pauseRequest;
  clearTimeout(pauseTimer);
  $('ai-pause').hidden = true;
  if (!url || !settings.enabled || !settings.recs.enabled || !settings.recs.ai.enabled) return;
  const pause = await mytubeProfilePause(settings.recs.ai.profile).catch(() => null);
  if (n !== pauseRequest) return;
  if (!pause) return;
  $('ai-pause-label').textContent = pause.code === 'rate' ? 'AI paused · rate limit' : 'AI paused · usage limit';
  $('ai-pause').hidden = false;
  pauseTimer = setTimeout(refreshAiPause, Math.min(2147483647, pause.retryAt - Date.now()));
}

function showMessage(message) {
  $('status').textContent = message;
  $('status').hidden = !message;
}

function applyControls() {
  $('enabled').disabled = false;
  $('enabled').checked = settings.enabled;
  $('power-label').textContent = settings.enabled ? 'On' : 'Paused';
  $('grayscale').checked = settings.toggles.grayscale;
  $('grayscale').disabled = !settings.enabled;
  $('filter-modes').disabled = !settings.enabled;
  $('pick').disabled = !settings.enabled || !report;
  const mode = settings.recs.enabled ? (settings.recs.filterMode || 'focused') : 'off';
  $('filter-modes').querySelector('input[value="' + mode + '"]').checked = true;
  const hints = {
    off:'YouTube recommendations pass through.',
    balanced:'Keep a wider mix of videos on Home.',
    focused:'Hide more Home videos using your feedback.',
  };
  $('filter-hint').textContent = settings.enabled ? hints[mode] : 'Turn on MyTube to apply your preferences.';
  renderReport();
}

function tabContext() {
  if (!url) return 'YouTube preferences';
  if (url.pathname === '/') return 'YouTube Home';
  if (url.pathname === '/watch') return 'YouTube video';
  if (url.pathname === '/results') return 'YouTube search';
  if (url.pathname === '/feed/subscriptions') return 'YouTube subscriptions';
  return 'YouTube';
}

function renderReport() {
  const ch = url?.pathname === '/watch' && report?.recs?.channel;
  const score = ch ? (settings.recs.channels[ch.key]?.boost ?? ch.boost ?? 0) : 0;
  $('channel').hidden = !(ch && settings.enabled && settings.recs.enabled);
  if (ch) {
    $('ch-name').textContent = ch.name || ch.key;
    $('ch-preference').textContent = score <= -1000 ? '· Hidden' :
      score === 0 ? '' : '· Score ' + (score > 0 ? '+' : '') + score;
    $('ch-less').disabled = $('ch-more').disabled = score <= -1000;
    $('ch-block').textContent = score <= -1000 ? 'Unhide' : 'Hide';
    $('ch-block').title = score <= -1000 ? 'Reset this channel to its normal score' : 'Hide recommendations from this channel';
  }

  const recs = report?.recs;
  const feed = settings.enabled && settings.recs.enabled && url?.pathname !== '/watch' &&
    recs?.enabled && settings.recs.pages[recs.page] && recs.scored > 0;
  $('feed-count').hidden = !feed;
  if (feed) $('hidden-count').textContent = (recs.hidden || 0) + ' of ' + recs.scored;

  const items = [];
  if (feed) {
    items.push(['Dimmed', recs.dimmed || 0], ['Cards with titles', (recs.titled || 0) + ' of ' + (recs.cards || 0)], ['Feedback bars', recs.bars || 0]);
  }
  if (settings.enabled && url?.pathname === '/watch') {
    const q = report?.quality, sb = report?.sponsorblock;
    if (q) {
      items.push(['Video quality', QUALITY_LABEL[q.applied] || q.applied], ['Quality rule', q.rule]);
      const c = q.context || {};
      if (c.playerWidth && c.playerHeight) items.push(['Player', c.playerWidth + ' × ' + c.playerHeight]);
      if (c.downlink != null) items.push(['Network estimate', c.downlink + ' Mbps']);
      if (c.speedMbps != null) items.push(['Measured speed', c.speedMbps + ' Mbps']);
    }
    if (sb?.videoID === url.searchParams.get('v') && sb.videoID) {
      items.push(['SponsorBlock', (sb.skipped || 0) + ' skipped of ' + (sb.segments || 0)]);
    }
    if (ch && settings.recs.enabled) {
      items.push(['Channel score', String(score)]);
      if (ch.affinity != null) {
        items.push(['Channel affinity', ch.affinity], ['Videos opened', ch.watched], ['Average completion', ch.completion + '%']);
      }
    }
  }
  const list = document.createDocumentFragment();
  for (const [label,value] of items) {
    if (value == null || value === '') continue;
    const term = document.createElement('dt'), data = document.createElement('dd');
    term.textContent = label;
    data.textContent = value;
    list.append(term,data);
  }
  $('details').hidden = !list.childElementCount;
  $('diagnostics').replaceChildren(list);
}

async function refreshReport() {
  const n = ++statusRequest;
  if (!url || !tab?.id) return;
  try {
    const next = await chrome.tabs.sendMessage(tab.id, {type:'status'}, {frameId:0});
    if (n !== statusRequest) return;
    if (!next) throw new Error();
    report = next;
    showMessage('');
  } catch {
    if (n !== statusRequest) return;
    report = null;
    showMessage('Reload this YouTube tab to use its controls.');
  }
  applyControls();
}

function scheduleReport() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refreshReport, 250);
}

function write(change) {
  // Each click changes one preference on the latest saved settings. Serialize
  // quick interactions so a previous write cannot undo the following click.
  writes = writes.then(async () => {
    const next = await mytubeLoad();
    change(next);
    await mytubeSave(next);
    settings = next;
    applyControls();
    showMessage('');
    scheduleReport();
  }).catch(async () => {
    settings = await mytubeLoad();
    applyControls();
    showMessage('Could not save this change. Try again.');
  });
}

function adjustChannel(delta) {
  const ch = report?.recs?.channel;
  if (!ch) return;
  write(s => {
    const previous = s.recs.channels[ch.key]?.boost ?? ch.boost ?? 0;
    const boost = delta === null ? (previous <= -1000 ? 0 : -1000) : previous + delta;
    s.recs.channels[ch.key] = {name:ch.name || ch.key, boost};
  });
}

async function init() {
  [settings, [tab]] = await Promise.all([mytubeLoad(), chrome.tabs.query({active:true, currentWindow:true})]);
  const address = URL.parse(tab?.url || '');
  url = address?.origin === 'https://www.youtube.com' ? address : null;
  $('context').textContent = tabContext();
  $('pick').hidden = !url;
  $('open-youtube').hidden = !!url;
  applyControls();
  refreshAiPause();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (['session', 'local'].includes(area) && changes['mytubeAiPause:' + settings.recs.ai.profile]) refreshAiPause();
    if (area !== 'local' || !changes.settings) return;
    const data = changes.settings.newValue;
    if (data && data.savedAt < settings.savedAt) return;
    settings = mytubeMerge(data);
    applyControls();
    refreshAiPause();
    scheduleReport();
  });
  $('enabled').addEventListener('change', event => {
    const checked = event.target.checked;
    write(s => { s.enabled = checked; });
  });
  $('grayscale').addEventListener('change', event => {
    const checked = event.target.checked;
    write(s => { s.toggles.grayscale = checked; });
  });
  $('filter-modes').addEventListener('change', event => {
    const value = event.target.value;
    write(s => {
      s.recs.enabled = value !== 'off';
      if (s.recs.enabled) s.recs.filterMode = value;
    });
  });
  $('ch-more').addEventListener('click', () => adjustChannel(20));
  $('ch-less').addEventListener('click', () => adjustChannel(-20));
  $('ch-block').addEventListener('click', () => adjustChannel(null));
  $('pick').addEventListener('click', async () => {
    try {
      await chrome.tabs.sendMessage(tab.id, {type:'startPicker'}, {frameId:0});
      window.close();
    } catch { showMessage('Reload this YouTube tab to pick an element.'); }
  });
  $('review').addEventListener('click', async () => {
    await chrome.tabs.create({url:chrome.runtime.getURL('review/review.html')});
    window.close();
  });
  $('options').addEventListener('click', async () => {
    await chrome.runtime.openOptionsPage();
    window.close();
  });
  if (url) {
    chrome.commands.getAll().then(list => {
      const shortcut = list.find(item => item.name === 'pick-element')?.shortcut;
      $('shortcut').textContent = shortcut || '';
      $('shortcut').hidden = !shortcut;
    }).catch(() => {});
    refreshReport().then(() => {
      if (!report || (url.pathname === '/' && !report.recs?.scored)) scheduleReport();
    });
  }
}

init().catch(() => showMessage('Could not load MyTube. Reopen this menu to try again.'));
