const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { webcrypto } = require('node:crypto');

const id = 'abcdefghijk';
const origin = 'https://www.youtube.com';
const owner = 'mytube-extension';
const sender = { id: owner, frameId: 0, tab: { id: 1 }, url: origin + '/' };
const message = { type: 'mytube-ai-assess', video: { id, title: 'Разбор', channel: 'Канал', duration: 800 },
  signals: { keywordHits: 2 }, manual: false };

function harness() {
  const ai = { enabled: true, profile: 'default', scenario: '', minutes: 0 };
  const settings = { enabled: true, recs: { enabled: true, ai, learn: { enabled: true }, interests: ['звук'], avoid: [] } };
  const session = {}, calls = [], urls = [];
  const history = [{ id: 'prior', at: Date.now() - 10000, title: 'Звук', vote: 'want' }];
  const local = { history };
  const player = { videoDetails: { videoId: id, shortDescription: 'Строка с } и "кавычками"', lengthSeconds: '800' },
    captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ languageCode: 'ru', baseUrl: origin + '/api/timedtext?v=' + id }] } } };
  let listener;
  const optionsUrl = 'chrome-extension://' + owner + '/options/options.html';
  const env = {
    result: { ok: true, verdict: 'watch', reason: 'Подходит по теме.' },
    watchPage: () => '<script>var ytInitialPlayerResponse = ' + JSON.stringify(player) + ';</script>',
    track: () => JSON.stringify({ events: [{ segs: [{ utf8: 'Введение' }] }, { segs: [{ utf8: 'в звук' }] }] }),
  };
  const chrome = {
    tabs: { async sendMessage(tabId, probe) { return { visible: env.visible ? await env.visible(tabId, probe) : true }; } },
    i18n: { getUILanguage: () => 'ru-RU' },
    storage: {
      onChanged: { addListener() {} },
      local: { async get() { return local; }, async set(value) { Object.assign(local, value); }, async remove(keys) { keys.forEach(k => delete local[k]); } },
      session: { async get() { return session; }, async set(value) { Object.assign(session, value); }, async remove(keys) { keys.forEach(k => delete session[k]); } },
    },
    runtime: { id: owner, getURL: () => optionsUrl, onMessage: { addListener(fn) { listener = fn; } },
      connectNative() {
        let notify;
        return { onDisconnect: { addListener() {} }, disconnect() {},
          onMessage: { addListener(fn) { notify = fn; } },
          postMessage(msg) { calls.push(msg); queueMicrotask(() => notify(typeof env.result === 'function' ? env.result(msg) : env.result)); } };
      } },
  };
  const box = vm.createContext({ chrome, crypto: webcrypto, TextEncoder, TextDecoder, AbortSignal, URL, Blob, btoa, setTimeout, clearTimeout,
    fetch: async (url, init) => {
      assert.equal(init.credentials, 'omit');
      urls.push(url);
      if (url.startsWith('https://i.ytimg.com/')) return env.image(url);
      return new Response(url.includes('/watch?') ? env.watchPage() : env.track());
    } });
  for (const file of ['registry.js', 'settings.js', 'vision.js', 'ai.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8'), box);
  }
  box.mytubeLoad = async () => settings;
  function send(msg = message, from = sender) {
    return new Promise(resolve => { if (!listener(msg, from, resolve)) resolve(undefined); });
  }
  return { env, ai, settings, history, local, session, calls, urls, player, box, send, optionsUrl };
}

function visualHarness() {
  const h = harness();
  h.ai.enabled = false;
  h.ai.visualEnabled = true;
  const refId = 'reference01';
  const imageUrl = videoId => 'https://i.ytimg.com/vi/' + videoId + '/hqdefault.jpg';
  h.history.push({ id: refId, vote: 'meh', why: ['visual:Bright arrows'], visualThumbnail: imageUrl(refId) });
  h.env.image = url => new Response(new Uint8Array([255, 216, url.includes(refId) ? 1 : 2, 255, 217]), { headers: { 'Content-Type': 'image/jpeg' } });
  // Chromium supplies these image APIs in service workers. Simulate only the
  // decoder/canvas here so the real fetch bounds, payload and hash are exercised.
  h.box.createImageBitmap = async blob => ({ width: 1280, height: 720, blob, close() {} });
  h.box.OffscreenCanvas = class {
    getContext() { return { drawImage: bitmap => { this.blob = bitmap.blob; } }; }
    async convertToBlob() { return this.blob; }
  };
  h.env.result = { ok: true, index: 1, reason: 'A bright arrow points toward the face on the left.' };
  const msg = { type: 'mytube-visual-assess', video: { id, thumbnail: imageUrl(id) } };
  return { ...h, msg, refId, imageUrl };
}

test('visual assessments compare actual candidate and example raster data, keep rules across sessions, and deduplicate pixel matches', async () => {
  const h = visualHarness();
  const [one, two] = await Promise.all([h.send(h.msg), h.send(h.msg)]);
  assert.equal(one.match, 'Bright arrows');
  assert.equal(one.reason, 'A bright arrow points toward the face on the left.');
  assert.match(one.sampleKey, /^[\da-f]{64}$/);
  assert.equal(h.local['mytubeVisualSample:' + one.sampleKey].image, h.calls[0].input.image);
  assert.equal(h.local.mytubeVisualHits.hits[0].reason, one.reason);
  assert.equal(two.match, one.match);
  assert.equal(h.urls.length, 2);
  const [m] = h.calls;
  assert.equal(m.action, 'ai-visual');
  assert.match(m.input.image, /^data:image\/jpeg;base64,/);
  assert.notEqual(m.input.rules[0].image, m.input.image);
  assert.deepEqual(Array.from(Object.keys(m.input)).sort(), ['image', 'rules']);
  assert.equal(h.local.mytubeVisualHits.hits[0].id, id);
  assert.equal((await h.send(h.msg)).match, one.match);
  assert.equal(h.calls.length, 1);
  // Same URL, changed image. The training example remains its original snapshot.
  h.env.image = () => new Response(new Uint8Array([255,216,3,255,217]), { headers: { 'Content-Type': 'image/jpeg' } });
  h.env.result = { ok: true, index: 0, reason: '' };
  assert.equal((await h.send(h.msg)).match, '');
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].input.rules[0].image, m.input.rules[0].image);
  assert.equal(h.local.mytubeVisualHits.hits.length, 0);
});

test('allowing a video exempts only its corrected rule and clearing the correction restores the original decision', async () => {
  const h = visualHarness();
  const first = await h.send(h.msg);
  const correction = { rule: first.match, mode: 'video', at: 10 };
  h.history.push({ id, visualCorrections: [correction] });
  assert.equal((await h.send(h.msg)).match, '');
  assert.equal(h.calls.length, 1);
  h.history.push({ id: 'another0001', vote: 'meh', why: ['visual:Warning tape'] });
  assert.equal((await h.send(h.msg)).match, 'Warning tape');
  assert.deepEqual(Array.from(h.calls[1].input.rules, r => r.text), ['Warning tape']);
  correction.mode = 'clear';
  assert.equal((await h.send(h.msg)).match, first.match);
});

test('visual feedback and review use the displayed replay frame even when the original artwork differs', async () => {
  const h = visualHarness();
  const image = 'data:image/jpeg;base64,/9gB/9k=';
  const digest = '2'.repeat(64);
  const key = 'mytube-frame:' + id + ':' + digest;
  h.box.MYTUBE_FRAME_CACHE = { exact: async (videoId, displayed) => {
    assert.equal(videoId, id);
    assert.equal(displayed, key);
    return {key, image};
  } };
  h.msg.video.thumbnail = key;
  const result = await h.send(h.msg);
  assert.equal(result.sampleKey, digest);
  assert.equal(h.calls[0].input.image, image);
  assert.equal(h.local['mytubeVisualSample:' + digest].image, image);
  assert.deepEqual(h.urls, [h.imageUrl(h.refId)]);
  assert.equal(h.box.mytubeThumbnailKey(key, h.refId), '');
  h.box.MYTUBE_FRAME_CACHE.exact = async () => null;
  assert.equal((await h.send(h.msg)).code, 'image');
  assert.equal(h.calls.length, 1);
});

test('similar corrections send the reviewed pixels and note only to the corrected rule, even after the CDN changes', async () => {
  const h = visualHarness();
  const first = await h.send(h.msg);
  const allowedImage = h.calls[0].input.image;
  h.history.push({ id, visualCorrections: [{ rule: first.match, mode: 'similar', sampleKey: first.sampleKey,
    thumbnail: h.imageUrl(id), note: 'Diagram labels are fine', at: 10 }] });
  const sameArt = { ...h.msg, video: {id:'identical01', thumbnail:h.imageUrl('identical01')} };
  assert.equal((await h.send(sameArt)).match, '');
  assert.equal(h.calls.length, 1);
  h.env.image = () => new Response(new Uint8Array([255,216,4,255,217]), {headers:{'content-type':'image/jpeg'}});
  h.history.push({ id: 'another0001', vote: 'meh', why: ['visual:Warning tape'] });
  h.env.result = msg => msg.input.rules[0].allowed ? { ok: true, index: 0, reason: '' }
    : { ok: true, index: 1, reason: 'Yellow-and-black tape crosses the center.' };
  const result = await h.send(sameArt);
  assert.equal(result.match, 'Warning tape');
  assert.equal(h.calls[1].input.rules[0].allowed[0].image, allowedImage);
  assert.equal(h.calls[1].input.rules[0].allowed[0].note, 'Diagram labels are fine');
  assert.equal(h.calls[2].input.rules[0].allowed, undefined);
  assert.equal(result.reason, 'Yellow-and-black tape crosses the center.');
});

test('an older allowed example in a later chunk still prevents hiding under the rule', async () => {
  const h = visualHarness();
  for (let n = 0; n < 4; n++) {
    const videoId = 'example000' + n;
    h.history.push({ id: videoId, visualCorrections: [{ rule: 'Bright arrows', mode: 'similar', at: 100-n,
      note: n === 3 ? 'Allow a sports diagram' : 'Allow style ' + n, thumbnail: h.imageUrl(videoId) }] });
  }
  h.env.image = url => new Response(new Uint8Array([255,216,url.includes(id) ? 15 : 4,255,217]), {headers:{'content-type':'image/jpeg'}});
  h.env.result = msg => msg.input.rules[0].allowed.some(x => x.note === 'Allow a sports diagram') ?
    { ok:true,index:0,reason:'' } : { ok:true,index:1,reason:'Arrows cross the center.' };
  assert.equal((await h.send(h.msg)).match, '');
  assert.deepEqual(h.calls.map(call => call.input.rules[0].allowed.length), [3,1]);
});

test('visual assessments respect toggles, sender, thumbnail identity, output bounds, server limits and recent rule edits', async () => {
  const h = visualHarness();
  const spoof = { ...h.msg, video: { id, thumbnail: h.imageUrl(h.refId) } };
  assert.equal((await h.send(spoof)).code, 'image');
  assert.equal(await h.send(h.msg, { ...sender, frameId: 2 }), undefined);
  h.ai.visualEnabled = false;
  assert.equal((await h.send(h.msg)).code, 'disabled');
  assert.equal(h.urls.length, 0);
  h.ai.visualEnabled = true;
  h.env.result = { ok: true, index: 2 };
  assert.equal((await h.send(h.msg)).code, 'response');
  h.env.result = { ok: false, code: 'limit', retryAt: Date.now() + 120000 };
  assert.equal((await h.send(h.msg)).code, 'limit');
  assert.equal((await h.send(h.msg)).code, 'limit');
  assert.equal(h.calls.length, 2);
  delete h.local['mytubeAiPause:default'];
  h.env.result = () => { h.history.pop(); return { ok: true, index: 1, reason: 'A bright arrow points toward the face on the left.' }; };
  assert.equal((await h.send(h.msg)).code, 'disabled');
  assert.equal(h.local.mytubeVisualHits, undefined);
});

test('later batches of visual rules are evaluated and malformed or oversized images never get a match', async () => {
  const h = visualHarness();
  h.history.push(...['C', 'D', 'E', 'F'].map(text => ({ id, vote: 'meh', why: ['visual:' + text] })));
  h.env.result = m => m.input.rules.length === 1 ? { ok: false, code: 'limit' } : { ok: true, index: 0, reason: '' };
  assert.equal((await h.send(h.msg)).code, 'limit');
  delete h.local['mytubeAiPause:default'];
  h.env.result = { ok: true, index: 1, reason: 'A bright arrow points toward the face on the left.' };
  assert.equal((await h.send(h.msg)).match, 'F');
  assert.equal(h.calls.length, 3);
  h.env.image = () => new Response('not an image', { headers: { 'Content-Type': 'text/html' } });
  assert.equal((await h.send(h.msg)).code, 'image');
  h.env.image = () => new Response(new Uint8Array(4 * 1024 * 1024 + 1), { headers: { 'Content-Type': 'image/jpeg' } });
  assert.equal((await h.send(h.msg)).code, 'image');
  assert.equal(h.calls.length, 3);
});

test('one assessment for duplicate tabs, with hour, evidence, preferences and a reusable explanation', async () => {
  const h = harness();
  const [one, two] = await Promise.all([h.send(), h.send()]);
  assert.equal(one.source, 'captions');
  assert.equal(two.reason, one.reason);
  assert.equal((await h.send()).reason, one.reason);
  assert.equal(h.calls.length, 1);
  const { video, context } = h.calls[0].input;
  assert.equal(video.transcript, 'Введение в звук');
  assert.equal(video.description, h.player.videoDetails.shortDescription);
  assert.equal(context.localHour, new Date().getHours());
  assert.equal(context.recentPreferences.likedExamples[0].title, 'Звук');
  h.ai.minutes = 15;
  await h.send();
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].input.context.minutes, 15);
  h.settings.recs.learn.enabled = false;
  await h.send();
  assert.equal(h.calls[2].input.context.recentPreferences, undefined);
  assert.equal(h.calls[2].input.context.signals.keywordHits, undefined);
});

test('show source honestly when caption tracks fail or the watch page has no data', async () => {
  const h = harness();
  h.env.track = () => '';
  assert.equal((await h.send()).source, 'description');
  h.ai.minutes = 2;
  h.env.watchPage = () => '<html></html>';
  assert.equal((await h.send()).source, 'card');
  h.ai.minutes = 3;
  h.env.watchPage = () => 'ytInitialPlayerResponse=' + JSON.stringify(h.player);
  h.player.captions.playerCaptionsTracklistRenderer.captionTracks[0].baseUrl = 'https://example.com/foo';
  assert.equal((await h.send()).source, 'description');
  assert.ok(h.urls.every(url => url.startsWith(origin)));
});

test('AI sees a matching past skip alongside explicit feedback, within the existing example limit', async () => {
  const h = harness();
  const now = Date.now();
  const day = 86400000;
  for (let i = 0; i < 4; i++) h.history.push({id:'explicit' + i, at:now - day, title:'Example ' + i,
    vote:'meh', why:['feedback:less-similar']});
  h.history.push({id:'oldskip0001', at:now - day * 2, title:'Matching episode', vote:'hide'});
  const msg = {...message, signals:{skipSimilarityPenalty:12, similarSkipId:'oldskip0001'}};
  await h.send(msg);
  const ctx = h.calls[0].input.context;
  const examples = ctx.recentPreferences.dislikedExamples;
  assert.equal(examples.length, 3);
  assert.equal(examples[0].title, 'Matching episode');
  assert.deepEqual(Array.from(examples[0].tags), ['Skipped in the feed']);
  assert.equal(examples[1].tags[0], 'Asked for fewer similar videos');
  assert.equal(ctx.signals.skipSimilarityPenalty, 12);
  assert.equal(ctx.signals.similarSkipId, undefined);
  const matched = h.history.find(row => row.id === 'oldskip0001');
  matched.feedbackAt = now - day * 31;
  await h.send(msg);
  assert.ok(h.calls[1].input.context.recentPreferences.dislikedExamples.every(row=>row.title !== 'Matching episode'));
  h.settings.recs.learn.enabled = false;
  await h.send(msg);
  assert.equal(h.calls[2].input.context.signals.skipSimilarityPenalty, undefined);
  assert.equal(h.calls[2].input.context.recentPreferences, undefined);
});

test('clip preferences and reported views reach the model and changing the filter invalidates a decision', async () => {
  const h = harness();
  h.settings.recs.filterMode = 'focused';
  h.settings.recs.reduceClips = true;
  const msg = { ...message, signals: {views: 88, channelWatched: 0} };
  await h.send(msg);
  assert.equal(h.calls[0].input.context.reduceClips, true);
  assert.equal(h.calls[0].input.context.signals.views, 88);
  h.settings.recs.filterMode = 'balanced';
  await h.send(msg);
  assert.equal(h.calls[1].input.context.reduceClips, false);
  h.settings.recs.filterMode = 'focused';
  h.settings.recs.reduceClips = false;
  await h.send({...msg, signals:{}});
  assert.equal(h.calls[2].input.context.reduceClips, false);
  assert.equal(h.calls[2].input.context.signals.views, undefined);
});

test('the public watch page can contain the matching video description even without player access', async () => {
  const h = harness();
  const meta = { currentVideoEndpoint: { watchEndpoint: { videoId: id } },
    contents: { twoColumnWatchNextResults: { results: { results: { contents: [
      { videoSecondaryInfoRenderer: { attributedDescription: { content: 'Текст автора' } } },
    ] } } } } };
  h.env.watchPage = () => 'var ytInitialData = ' + JSON.stringify(meta) + ';';
  assert.equal((await h.send()).source, 'description');
  assert.equal(h.calls[0].input.video.description, 'Текст автора');
  meta.currentVideoEndpoint.watchEndpoint.videoId = 'other';
  h.ai.minutes = 8;
  assert.equal((await h.send()).source, 'card');
});

test('visible transcript can upgrade the evidence only on its own watch page', async () => {
  const h = harness();
  h.env.watchPage = () => '';
  const direct = { ...message, manual: true, video: { ...message.video, transcript: 'Открытая расшифровка' } };
  assert.equal((await h.send(direct)).source, 'card');
  const from = { ...sender, url: origin + '/watch?v=' + id };
  assert.equal((await h.send(direct, from)).source, 'captions');
  assert.equal(h.calls[1].input.video.transcript, direct.video.transcript);
  assert.equal(h.urls.length, 1);
});

test('disabled and untrusted callers cannot issue requests or manage accounts', async () => {
  const h = harness();
  h.ai.enabled = false;
  assert.equal((await h.send()).code, 'disabled');
  h.ai.enabled = true;
  assert.equal(await h.send(message, { ...sender, frameId: 1 }), undefined);
  assert.equal(await h.send(message, { ...sender, id: 'another-extension' }), undefined);
  const login = { type: 'mytube-ai-login', profile: 'default' };
  assert.equal(await h.send(login), undefined);
  const opts = { id: owner, url: h.optionsUrl };
  assert.equal((await h.send({ ...login, profile: '../escape' }, opts)).code, 'profile');
  assert.equal(h.urls.length + h.calls.length, 0);
  await h.send(login, opts);
  assert.equal(h.calls[0].action, 'ai-login');
});

test('watch and player routes skip automatic work and keep manual assessment of the open video', async () => {
  const h = visualHarness();
  h.ai.enabled = true;
  for (const route of ['/watch?v=' + id, '/shorts/' + id, '/live/' + id, '/embed/' + id, '/playlist?list=A']) {
    const from = { ...sender, url: origin + route };
    assert.equal((await h.send(message, from)).code, 'offscreen');
    assert.equal((await h.send(h.msg, from)).code, 'offscreen');
  }
  const watch = { ...sender, tab:{id:1, url:origin + '/watch?v=' + id} }; // Same document after pushState.
  assert.equal((await h.send({ ...message, manual:true, video:{ id:'other000001', title:'Sidebar' } }, watch)).code, 'offscreen');
  assert.equal(h.urls.length + h.calls.length, 0);
  h.env.result = { ok:true, verdict:'watch', reason:'Manual check.' };
  const direct = { ...message, manual:true, video:{...message.video, transcript:'Visible on the watch page.'} };
  assert.equal((await h.send(direct, watch)).source, 'captions');
  assert.equal(h.calls[0].input.video.transcript, direct.video.transcript);
  assert.equal(h.calls.length, 1);
  h.env.result = { ok:true, index:0, reason:'' };
  assert.equal((await h.send(h.msg, { ...sender, url:watch.tab.url, tab:{id:1, url:origin+'/'} })).match, '');
  assert.equal(await h.send(h.msg, { ...sender, tab:{id:1, url:'https://example.com/'} }), undefined);
});

test('an automatic job rechecks the requesting feed after fetching evidence and releases the budget when the card leaves', async () => {
  const h = harness();
  let active = true;
  h.env.visible = (tabId, probe) => active && tabId === 1 && probe.id === id;
  h.env.watchPage = () => { active = false; return ''; };
  assert.equal((await h.send()).code, 'offscreen');
  assert.equal(h.session.mytubeAiBudget, undefined);
  assert.equal(h.calls.length, 0);
  const v = visualHarness();
  let checks = 0;
  v.env.visible = (tabId, probe) => probe.thumbnail === v.msg.video.thumbnail && ++checks === 1;
  assert.equal((await v.send(v.msg)).code, 'offscreen');
  assert.equal(v.calls.length, 0);
});

test('two tabs share a queued thumbnail request when only the second card remains eligible', async () => {
  const h = visualHarness();
  let started, release;
  const waiting = new Promise(resolve => { started = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  h.env.visible = async tabId => { if (tabId === 1) { started(); await gate; return false; } return true; };
  const first = h.send(h.msg);
  await waiting;
  const second = h.send(h.msg, { ...sender, tab: { id: 2 } });
  await new Promise(resolve => setImmediate(resolve));
  release();
  assert.equal((await first).match, 'Bright arrows');
  assert.equal((await second).match, 'Bright arrows');
  assert.equal(h.calls.length, 1);
});

test('subscription limit pauses manual and automatic evaluations with the same profile', async () => {
  const h = harness();
  h.env.result = { ok: false, code: 'limit', error: 'Лимит', retryAt: Date.now() + 3600000 };
  assert.equal((await h.send()).code, 'limit');
  assert.equal((await h.send({ ...message, manual: true })).retryAt, h.env.result.retryAt);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].profile, 'default');
});

test('only account settings can list verified local profile names', async () => {
  const h = harness();
  const msg = { type: 'mytube-ai-profiles' };
  assert.equal(await h.send(msg), undefined);
  assert.equal(h.calls.length, 0);
  h.env.result = { ok: true, profiles: ['default', 'second', 'second', '../invalid', 2], email: 'private' };
  const r = await h.send(msg, { id: owner, url: h.optionsUrl + '#rec-ai' });
  assert.deepEqual(Array.from(r.profiles), ['default', 'second']);
  assert.deepEqual(Object.keys(r).sort(), ['ok', 'profiles']);
  assert.equal(h.calls[0].action, 'ai-profiles');
  assert.equal(h.calls[0].profile, undefined);
  assert.equal(h.urls.length, 0);
});

test('a late limit belongs to the requesting profile and survives reauthorization and session restarts', async () => {
  const h = visualHarness();
  const opts = { id: owner, url: h.optionsUrl };
  h.ai.enabled = true;
  const retryAt = Date.now() + 120000;
  h.env.result = () => {
    h.ai.profile = 'second';
    return { ok: false, code: 'limit', retryAt };
  };
  assert.equal((await h.send()).code, 'disabled');
  assert.equal(h.local['mytubeAiPause:default'].retryAt, retryAt);
  assert.equal(h.local['mytubeAiPause:second'], undefined);
  h.env.result = { ok: true, verdict: 'watch', reason: 'Interesting topic.' };
  assert.equal((await h.send()).ok, true);
  h.ai.profile = 'default';
  h.env.result = { ok: true };
  assert.equal((await h.send({ type: 'mytube-ai-login', profile: 'default' }, opts)).ok, true);
  for (const k of Object.keys(h.session)) delete h.session[k];
  assert.equal((await h.send(h.msg)).retryAt, retryAt);
  assert.equal((await h.send()).retryAt, retryAt);
  assert.deepEqual(h.calls.map(m => m.profile), ['default', 'second', 'default']);
});

test('transient transport throttling shares its retry time across both model features', async () => {
  const h = visualHarness();
  h.ai.enabled = true;
  h.env.result = { ok: false, code: 'rate', error: 'Too many requests.', retryAt: Date.now() + 65000 };
  assert.equal((await h.send(h.msg)).code, 'rate');
  assert.equal((await h.send()).retryAt, h.env.result.retryAt);
  assert.equal(h.calls.length, 1);
  h.local['mytubeAiPause:default'].retryAt = Date.now() - 1;
  h.env.result = { ok: true, verdict: 'watch', reason: 'Interesting topic.' };
  assert.equal((await h.send()).ok, true);
  assert.equal(h.calls.length, 2);
});

test('local sign-out drops cached decisions even when the provider cannot confirm revocation', async () => {
  const h = harness();
  await h.send();
  assert.equal(h.session.mytubeAiCache.length, 1);
  h.env.result = { ok: false, code: 'revocation', error: 'Signed out locally.' };
  const result = await h.send({ type: 'mytube-ai-logout', profile: 'default' }, { id: owner, url: h.optionsUrl });
  assert.equal(result.code, 'revocation');
  assert.equal(h.session.mytubeAiCache, undefined);
});

test('recent preferences distinguish explicit feedback, watch signals and stale entries', async () => {
  const h = harness();
  const now = Date.now();
  const rated = { tags: [{ id: 'bad', label: 'Too long', weight: -2 }], cardTags: [] };
  const history = [
    { id: 'a', at: now - 1, title: 'Low rated', vote: 'want', tags: ['bad'], watched: 600, duration: 600 },
    { id: 'b', at: now - 2, title: 'Finished', watched: 600, duration: 620 },
    { id: 'c', at: now - 3, title: 'Partial', watched: 120, duration: 900 },
    { id: 'old', at: now - 40 * 86400000, title: 'Expired', vote: 'want' },
  ];
  const p = h.box.mytubeRecentPreferences(history, rated, new Date(now));
  assert.equal(p.dislikedExamples[0].title, 'Low rated');
  assert.equal(p.dislikedExamples[0].tags[0], 'Too long');
  assert.deepEqual(Array.from(p.likedExamples, e => e.title), ['Finished']);
  assert.equal(p.typicalMinutes, 10);
  assert.equal(p.recentWatchCount, 3);
});
