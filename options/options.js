// Страница настроек MyTube. Все изменения сохраняются сразу.

const QUALITY_OPTIONS = [
  ['auto', 'Авто (решает YouTube)'],
  ['fit', 'По размеру плеера (с учётом масштаба экрана)'],
  ['max', 'Максимум доступного'],
  ['highres', '4320p (8K)'], ['hd2880', '2880p'], ['hd2160', '2160p (4K)'], ['hd1440', '1440p'],
  ['hd1080', '1080p'], ['hd720', '720p'], ['large', '480p'], ['medium', '360p'], ['small', '240p'], ['tiny', '144p'],
];

const KEYS = [
  { k: 'playerHeight', t: 'number', l: 'Высота плеера, px' },
  { k: 'playerWidth', t: 'number', l: 'Ширина плеера, px' },
  { k: 'windowHeight', t: 'number', l: 'Высота окна браузера, px' },
  { k: 'windowWidth', t: 'number', l: 'Ширина окна браузера, px' },
  { k: 'screenHeight', t: 'number', l: 'Высота экрана, px' },
  { k: 'screenWidth', t: 'number', l: 'Ширина экрана, px' },
  { k: 'dpr', t: 'number', l: 'Масштаб экрана (devicePixelRatio)' },
  { k: 'fullscreen', t: 'bool', l: 'Полноэкранный режим' },
  { k: 'theater', t: 'bool', l: 'Театральный режим' },
  { k: 'pip', t: 'bool', l: 'Картинка в картинке' },
  { k: 'downlink', t: 'number', l: 'Скорость по оценке браузера, Мбит/с (не больше 10, часто занижена)' },
  { k: 'effectiveType', t: 'enum', l: 'Тип сети по данным браузера', values: ['slow-2g', '2g', '3g', '4g'] },
  { k: 'saveData', t: 'bool', l: 'В браузере включена экономия трафика' },
  { k: 'speedMbps', t: 'number', l: 'Замеренная скорость, Мбит/с (нужен замер)' },
  { k: 'hour', t: 'number', l: 'Час суток, 0–23' },
  { k: 'live', t: 'bool', l: 'Прямая трансляция' },
  { k: 'maxAvailable', t: 'number', l: 'Максимальное доступное качество видео, px' },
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
  const doSave = async () => {
    await mytubeSave(S);
    $('saved').textContent = 'Сохранено ' + new Date().toLocaleTimeString();
  };
  if (immediate) return doSave();
  saveTimer = setTimeout(doSave, 300);
}

// ---------- переключатели ----------
function renderGroups() {
  const nav = $('nav-groups');
  const root = $('groups');
  nav.innerHTML = MYTUBE_GROUPS.map((g) => `<a href="#g-${g.id}">${esc(g.title)}</a>`).join('');
  root.innerHTML = MYTUBE_GROUPS.map((g) => {
    const items = MYTUBE_REGISTRY.filter((it) => it.group === g.id);
    return `<section id="g-${g.id}"><h2>${esc(g.title)}</h2>${items.map(renderToggle).join('')}</section>`;
  }).join('');
}

function renderToggle(it) {
  const on = !!S.toggles[it.id];
  const dim = it.requires && !it.requires.every((id) => S.toggles[id]);
  return `<label class="row${dim ? ' dim' : ''}"><input type="checkbox" data-toggle="${it.id}"${on ? ' checked' : ''}>
    <span><b>${esc(it.label)}</b>${it.hint ? `<small>${esc(it.hint)}</small>` : ''}${it.words ? `<small>Ищет в бейджах: ${esc(it.words.join(', '))}</small>` : ''}${it.pattern ? `<small>Ищет в бейджах по регулярному выражению: ${esc(it.pattern)}</small>` : ''}${it.css ? `<code>${esc(it.css)}</code>` : ''}${it.action ? '<small>Поведение (не CSS)</small>' : ''}</span></label>`;
}

// ---------- свои элементы ----------
function renderCustom() {
  const root = $('custom-list');
  if (!S.custom.length) {
    root.innerHTML = '<p class="muted">Пока пусто.</p>';
    return;
  }
  root.innerHTML = S.custom
    .map(
      (c, i) => `<div class="custom-item" data-i="${i}">
        <input type="checkbox" data-f="enabled"${c.enabled ? ' checked' : ''}>
        <input data-f="label" value="${esc(c.label)}" placeholder="Название">
        <input data-f="selector" value="${esc(c.selector)}" placeholder="Селектор">
        <button class="icon danger" data-act="del" title="Удалить">✕</button>
      </div>`
    )
    .join('');
}

function selectorOk(sel) {
  try { document.createDocumentFragment().querySelector(sel); return true; } catch (e) { return false; }
}

// ---------- качество ----------
function qualitySelect(cls, value) {
  return `<select class="${cls}">${QUALITY_OPTIONS.map(([v, l]) => `<option value="${v}"${v === value ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
}

function valueControl(key, value, keyBy) {
  const k = (keyBy || KEY_BY)[key];
  if (!k || k.t === 'string') return `<input class="val" value="${esc(value)}">`;
  if (k.t === 'bool') {
    const v = String(value) === 'true';
    return `<select class="val"><option value="true"${v ? ' selected' : ''}>да</option><option value="false"${!v ? ' selected' : ''}>нет</option></select>`;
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
          <input type="checkbox" class="r-enabled"${r.enabled ? ' checked' : ''} title="Включено">
          <input class="name" value="${esc(r.name)}" placeholder="Название правила">
          ${qualitySelect('r-quality', r.quality)}
          <span>
            <button class="icon" data-act="up" title="Выше">↑</button>
            <button class="icon" data-act="down" title="Ниже">↓</button>
            <button class="icon danger" data-act="del" title="Удалить">✕</button>
          </span>
        </div>
        <div class="conds">${r.when.map((w, j) => renderCond(w, j)).join('')}</div>
        <div class="foot"><button class="icon" data-act="addcond">+ условие</button></div>
      </div>`
    )
    .join('');
}

// Какие операторы подходят ключу: текстовым — contains/!contains/~/=/!=, остальным — числовые.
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
    <button class="icon danger" data-act="delcond" title="Удалить условие">✕</button>
  </div>`;
}

function defaultCondValue(k) {
  if (!k) return 0;
  if (k.t === 'bool') return 'true';
  if (k.t === 'enum') return k.values[0];
  if (k.t === 'string') return '';
  return 0;
}

// ---------- рекомендации ----------
const RKEYS = MYTUBE_RECS_KEYS;
const RKEY_BY = Object.fromEntries(RKEYS.map((k) => [k.k, k]));
const PAGE_LABELS = { home: 'Главная', subs: 'Подписки', search: 'Поиск', related: 'Справа от видео', channel: 'Страницы каналов', other: 'Остальные страницы' };
let HISTORY = [];

function renderRecsStatic() {
  const r = S.recs;
  $('r-enabled').checked = r.enabled;
  $('r-hide').value = r.hideBelow;
  $('r-dim').value = r.dimBelow;
  $('r-sort').checked = r.sort;
  $('r-score').checked = r.showScore;
  $('r-learn').checked = r.learn.enabled;
  $('r-pages').innerHTML = '<div class="pages">' + Object.keys(r.pages).map((p) =>
    `<label class="row"><input type="checkbox" data-page="${p}"${r.pages[p] ? ' checked' : ''}><span>${esc(PAGE_LABELS[p] || p)}</span></label>`).join('') + '</div>';
  $('r-keys-table').innerHTML = RKEYS.map((k) => `<tr><td>${k.k}</td><td>${esc(k.l)}${k.values ? ` (${k.values.join(', ')})` : ''}</td></tr>`).join('');
}

function renderRecsRules() {
  $('r-rules').innerHTML = S.recs.rules
    .map(
      (r, i) => `<div class="rule${r.enabled ? '' : ' off'}" data-r="${i}">
        <div class="head recs">
          <input type="checkbox" class="r-enabled"${r.enabled ? ' checked' : ''} title="Включено">
          <input class="name" value="${esc(r.name)}" placeholder="Название правила">
          <input class="r-score" type="number" step="5" value="${esc(r.score)}" title="Баллы (минус — хуже, плюс — лучше)">
          <span>
            <button class="icon" data-act="up" title="Выше">↑</button>
            <button class="icon" data-act="down" title="Ниже">↓</button>
            <button class="icon danger" data-act="del" title="Удалить">✕</button>
          </span>
        </div>
        <div class="conds">${r.when.map((w, j) => renderCond(w, j, RKEYS, RKEY_BY)).join('')}</div>
        <div class="foot"><button class="icon" data-act="addcond">+ условие</button></div>
      </div>`
    )
    .join('');
}

function renderChannels() {
  const entries = Object.entries(S.recs.channels);
  if (!entries.length) {
    $('r-channels').innerHTML = '<p class="muted">Пока пусто.</p>';
    return;
  }
  $('r-channels').innerHTML = entries
    .map(([key, c]) => `<div class="ch-item" data-key="${esc(key)}">
      <input data-f="name" value="${esc(c.name)}" placeholder="Название">
      <code>${esc(key)}</code>
      <input data-f="boost" type="number" step="5" value="${esc(c.boost)}">
      <button class="icon danger" data-act="del" title="Удалить">✕</button>
    </div>`)
    .join('');
}

function renderProfile() {
  const p = MYTUBE_RECS.buildProfile(HISTORY);
  const chans = Object.values(p.channels).sort((a, b) => b.affinity - a.affinity || b.n - a.n);
  const terms = Object.entries(p.terms).sort((a, b) => b[1].w - a[1].w).slice(0, 30);
  const fmt = (n) => n.toLocaleString('ru-RU');
  if (!HISTORY.length) {
    $('r-profile').innerHTML = '<p class="muted">Истории пока нет: посмотрите несколько видео, и здесь появятся каналы и слова.</p>';
    return;
  }
  $('r-profile').innerHTML = `<p class="muted">Записей: ${fmt(HISTORY.length)}, каналов: ${fmt(chans.length)}.</p>
    <div class="profile">
      <div><h4>Каналы (привязанность / открыто / досматриваю)</h4><table>
        ${chans.slice(0, 25).map((c) => `<tr><td>${esc(c.name)}</td><td class="num">${c.affinity}</td><td class="num">${c.n}</td><td class="num">${Math.round(c.completion * 100)} %</td></tr>`).join('')}
        ${chans.length > 25 ? `<tr><td class="muted" colspan="4">… и ещё ${chans.length - 25}</td></tr>` : ''}
      </table></div>
      <div><h4>Слова из заголовков (вес)</h4><table>
        ${terms.map(([t, v]) => `<tr><td>${esc(v.word)}</td><td class="num">${v.w}</td></tr>`).join('')}
        ${!terms.length ? '<tr><td class="muted">Пока мало досмотренных видео.</td></tr>' : ''}
      </table></div>
    </div>`;
}

// ---------- SponsorBlock ----------
const SB_CATS = [
  ['sponsor', 'Спонсор', 'Платная реклама внутри видео.'],
  ['selfpromo', 'Самореклама', 'Мерч, патреон, свои другие видео.'],
  ['interaction', 'Просьбы подписаться', '«Ставьте лайк, подписывайтесь».'],
  ['intro', 'Интро', 'Заставка, приветствие без содержания.'],
  ['outro', 'Концовка', 'Титры, прощание.'],
  ['preview', 'Превью / рекап', 'Нарезка того, что будет дальше, или пересказ прошлого.'],
  ['music_offtopic', 'Не музыка', 'В музыкальных видео: всё, что не музыка.'],
  ['filler', 'Филлер', 'Шутки и болтовня не по теме. Агрессивная категория.'],
];
const SB_MODES = [['skip', 'пропускать'], ['mute', 'глушить звук'], ['mark', 'только метка'], ['off', 'выключено']];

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

function loadHistoryForProfile() {
  chrome.storage.local.get('history', (d) => {
    HISTORY = Array.isArray(d && d.history) ? d.history : [];
    renderProfile();
  });
}

function bindRecs() {
  const r = () => S.recs;
  $('r-enabled').addEventListener('change', (e) => { r().enabled = e.target.checked; save(); });
  $('r-sort').addEventListener('change', (e) => { r().sort = e.target.checked; save(); });
  $('r-score').addEventListener('change', (e) => { r().showScore = e.target.checked; save(); });
  $('r-learn').addEventListener('change', (e) => { r().learn.enabled = e.target.checked; save(); });
  $('r-hide').addEventListener('input', (e) => { if (e.target.value !== '') { r().hideBelow = Number(e.target.value); save(); } });
  $('r-dim').addEventListener('input', (e) => { if (e.target.value !== '') { r().dimBelow = Number(e.target.value); save(); } });
  $('r-pages').addEventListener('change', (e) => {
    const p = e.target.dataset.page;
    if (!p) return;
    r().pages[p] = e.target.checked;
    save();
  });

  $('r-rule-add').addEventListener('click', () => {
    r().rules.push({ enabled: true, name: 'Новое правило', score: -20, when: [{ key: 'title', op: 'contains', value: '' }] });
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

  // каналы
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

  // история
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
      b.textContent = 'Точно очистить? Нажмите ещё раз';
      setTimeout(() => { delete b.dataset.armed; b.textContent = 'Очистить историю'; }, 4000);
      return;
    }
    delete b.dataset.armed;
    b.textContent = 'Очистить историю';
    HISTORY = [];
    await chrome.storage.local.set({ history: [] });
    renderProfile();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.history) {
      HISTORY = Array.isArray(changes.history.newValue) ? changes.history.newValue : [];
      renderProfile();
    }
  });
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

// ---------- общий рендер ----------
function renderAll() {
  $('enabled').checked = S.enabled;
  renderGroups();
  renderCustom();
  renderQualityStatic();
  renderRules();
  renderRecsStatic();
  renderRecsRules();
  renderChannels();
  renderSponsorBlock();
}

// ---------- события ----------
function bind() {
  $('enabled').addEventListener('change', (e) => { S.enabled = e.target.checked; save(); });

  $('groups').addEventListener('change', (e) => {
    const id = e.target.dataset.toggle;
    if (!id) return;
    S.toggles[id] = e.target.checked;
    save();
    renderGroups(); // обновить подсветку зависимых
  });

  // свои элементы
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
    if (!sel) { err.textContent = 'Введите селектор.'; return; }
    if (!selectorOk(sel)) { err.textContent = 'Селектор с ошибкой синтаксиса.'; return; }
    err.textContent = '';
    S.custom.push({ id: mytubeId(), label: $('custom-label').value.trim() || sel, selector: sel, enabled: true });
    $('custom-label').value = '';
    $('custom-selector').value = '';
    save();
    renderCustom();
  });

  // качество — простые поля
  $('q-enabled').addEventListener('change', (e) => { S.quality.enabled = e.target.checked; save(); });
  $('q-resize').addEventListener('change', (e) => { S.quality.reapplyOnResize = e.target.checked; save(); });
  $('q-manual').addEventListener('change', (e) => { S.quality.respectManual = e.target.checked; save(); });
  $('q-fallback').addEventListener('change', (e) => { S.quality.fallback = e.target.value; save(); });
  $('probe-enabled').addEventListener('change', (e) => { S.quality.probe.enabled = e.target.checked; save(); });
  $('probe-url').addEventListener('input', (e) => { S.quality.probe.url = e.target.value.trim(); save(); });
  $('probe-ttl').addEventListener('input', (e) => { const v = Number(e.target.value); if (v > 0) { S.quality.probe.ttlMinutes = v; save(); } });

  // правила
  $('rule-add').addEventListener('click', () => {
    S.quality.rules.push({ enabled: true, name: 'Новое правило', quality: 'hd1080', when: [{ key: 'playerHeight', op: '<', value: 500 }] });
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

  // экспорт / импорт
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
    ioMsg('Скопировано в буфер обмена.', true);
  });
  $('import').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const obj = JSON.parse(await file.text());
      if (!obj || typeof obj !== 'object' || !obj.toggles) throw new Error('Это не файл настроек MyTube.');
      S = mytubeMerge(obj);
      await save(true);
      renderAll();
      ioMsg('Импортировано.', true);
    } catch (err) {
      ioMsg('Ошибка импорта: ' + err.message, false);
    }
  });
  $('reset').addEventListener('click', async () => {
    if (!$('reset').dataset.armed) {
      $('reset').dataset.armed = '1';
      $('reset').textContent = 'Точно сбросить? Нажмите ещё раз';
      setTimeout(() => { delete $('reset').dataset.armed; $('reset').textContent = 'Сбросить к стандартным'; }, 4000);
      return;
    }
    delete $('reset').dataset.armed;
    $('reset').textContent = 'Сбросить к стандартным';
    S = mytubeDefaults();
    await save(true);
    renderAll();
    ioMsg('Сброшено.', true);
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
  bindSponsorBlock();
  loadHistoryForProfile();
}
init();
