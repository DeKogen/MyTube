const QUALITY_LABEL = {
  auto: 'авто', manual: 'вручную', tiny: '144p', small: '240p', medium: '360p', large: '480p', hd720: '720p',
  hd1080: '1080p', hd1440: '1440p', hd2160: '2160p', hd2880: '2880p', highres: '4320p',
};

const $ = (id) => document.getElementById(id);

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function init() {
  const s = await mytubeLoad();
  $('enabled').checked = s.enabled;
  $('enabled').addEventListener('change', async (e) => {
    const cur = await mytubeLoad();
    cur.enabled = e.target.checked;
    await mytubeSave(cur);
    refreshStatus();
  });
  $('options').addEventListener('click', () => chrome.runtime.openOptionsPage());
  $('ch-more').addEventListener('click', () => adjustChannel(20));
  $('ch-less').addEventListener('click', () => adjustChannel(-20));
  $('ch-block').addEventListener('click', () => adjustChannel(null));
  $('pick').addEventListener('click', async () => {
    const tab = await activeTab();
    if (!tab || !tab.url || !tab.url.startsWith('https://www.youtube.com/')) {
      $('status').textContent = 'Откройте вкладку YouTube и нажмите снова.';
      return;
    }
    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'startPicker' });
      window.close();
    } catch (e) {
      $('status').textContent = 'Перезагрузите вкладку YouTube — скрипт ещё не загружен.';
    }
  });
  refreshStatus();
}

let currentChannel = null;

async function adjustChannel(delta) {
  if (!currentChannel) return;
  const s = await mytubeLoad();
  const prev = s.recs.channels[currentChannel.key];
  const boost = delta === null ? -1000 : (prev ? prev.boost : 0) + delta;
  s.recs.channels[currentChannel.key] = { name: currentChannel.name || currentChannel.key, boost };
  await mytubeSave(s);
  refreshStatus();
}

async function refreshStatus() {
  const tab = await activeTab();
  if (!tab || !tab.url || !tab.url.startsWith('https://www.youtube.com/')) {
    $('status').textContent = 'Это не вкладка YouTube.';
    return;
  }
  try {
    const r = await chrome.tabs.sendMessage(tab.id, { type: 'status' });
    let text = '';
    if (r && r.quality) {
      const q = r.quality;
      text =
        `Качество: ${QUALITY_LABEL[q.applied] || q.applied}\nПравило: ${q.rule}` +
        (q.context.playerWidth ? `\nПлеер: ${q.context.playerWidth}×${q.context.playerHeight}` : '') +
        (q.context.downlink !== null && q.context.downlink !== undefined ? `, сеть ≈ ${q.context.downlink} Мбит/с` : '') +
        (q.context.speedMbps !== null && q.context.speedMbps !== undefined ? `, замер ${q.context.speedMbps} Мбит/с` : '');
    } else {
      text = 'Качество ещё не применялось на этой вкладке.';
    }
    if (r && r.recs && r.recs.enabled) {
      text += `\nКарточек оценено: ${r.recs.scored}, скрыто: ${r.recs.hidden}, затемнено: ${r.recs.dimmed}`;
    }
    if (r && r.sponsorblock && r.sponsorblock.videoID) {
      text += `\nSponsorBlock: сегментов ${r.sponsorblock.segments}, пропущено ${r.sponsorblock.skipped}`;
    }
    $('status').textContent = text;

    const ch = r && r.recs && r.recs.channel;
    currentChannel = ch || null;
    $('channel').hidden = !ch;
    if (ch) {
      $('ch-name').textContent = ch.name || ch.key;
      const parts = [];
      if (ch.boost) parts.push(`бонус ${ch.boost > 0 ? '+' : ''}${ch.boost}`);
      if (ch.affinity !== null) parts.push(`привязанность ${ch.affinity}, открыто ${ch.watched}, досматриваю ${ch.completion} %`);
      $('ch-info').textContent = parts.length ? parts.join(' · ') : 'Канал ещё не встречался в истории.';
    }
  } catch (e) {
    $('status').textContent = 'Перезагрузите вкладку YouTube — скрипт ещё не загружен.';
  }
}

init();
