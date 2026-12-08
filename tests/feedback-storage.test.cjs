const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

function harness(history = []) {
  const state = { history };
  const box = vm.createContext({ URL, chrome: { storage: {
    onChanged: { addListener() {} },
    local: {
      async get() { return structuredClone(state); },
      async set(change) { Object.assign(state, structuredClone(change)); },
    },
  } } });
  for (const name of ['registry', 'settings', 'history', 'review-history', 'sync']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', name + '.js'), 'utf8'), box);
  }
  const send = (kind, at, fields = {}) => box.recordHistoryChange({ id: 'abcdefghijk', kind, at, title: 'Музыка', key: '@music', ...fields });
  return { box, state, send };
}

test('writes from two tabs preserve opens, watch time, tags, and card feedback', async () => {
  const { send, state } = harness();
  await Promise.all([
    send('open', 100),
    send('watch', 110, { seconds: 40 }),
    send('feedback', 120, { vote: 'later', snoozeUntil: 200 }),
    send('tag', 130, { tag: 'quality', selected: true }),
    send('watch', 140, { seconds: 30 }),
    send('tag', 150, { tag: 'useful', selected: true }),
  ]);
  const [h] = state.history;
  assert.equal(state.history.length, 1);
  assert.equal(h.openedAt, 100);
  assert.equal(h.watched, 70);
  assert.equal(h.vote, 'later');
  assert.equal(h.feedbackAt, 120);
  assert.equal(h.snoozeUntil, 200);
  assert.deepEqual(h.tags, ['quality', 'useful']);
  assert.equal(h.at, 150);
});

test('a single local write updates the channel boost together with the latest choice', async () => {
  const { send, state } = harness();
  assert.equal((await send('feedback', 100, { vote: 'love' })).boostDelta, 20);
  assert.equal((await send('feedback', 101, { vote: 'channel' })).boostDelta, -1020);
  await assert.rejects(send('feedback', 103, { expectedFeedbackAt: 100 }));
  assert.equal(state.settings.recs.channels['@music'].boost, -1000);
  assert.equal(state.history[0].vote, 'channel');
  await send('feedback', 104, { expectedFeedbackAt: 101 });
  assert.equal(state.settings.recs.channels['@music'].boost, 0);
  assert.equal(state.history[0].vote, undefined);
});

test('sync keeps an undo, including across a later playback on a legacy device', () => {
  const { box } = harness();
  const cleared = { id: 'abcdefghijk', feedbackAt: 150, at: 150, openedAt: 110 };
  const old = { id: cleared.id, at: 200, vote: 'meh', why: ['notnow'], watched: 60 };
  for (const [a, b] of [[old, cleared], [cleared, old]]) {
    const [merged] = box.mergeHistory([a], [b]);
    assert.equal(merged.watched, 60);
    assert.equal(merged.vote, undefined);
    assert.equal(merged.why, undefined);
    assert.equal(merged.feedbackAt, 150);
    assert.equal(merged.openedAt, 110);
  }
});

test('resuming a video does not restart a legacy snooze', async () => {
  const id = 'abcdefghijk';
  const { send, state, box } = harness([{ id, at: 100, watched: 0, vote: 'meh', why: ['notnow'] }]);
  await send('watch', 86500000, { seconds: 60 });
  assert.equal(state.history[0].feedbackAt, 100);
  assert.equal(box.mytubeCardDecision(state.history[0], 86500000).hide, false);
});

test('allowing a preview rule releases every copy and preserves other preferences across sync', async () => {
  const rule = 'hide-title:celebrity gossip';
  const format = 'format:reaction';
  const strict = 'strict:' + format;
  const old = [
    { id: 'abcdefghijk', at: 100, feedbackAt: 100, vote: 'meh', why: [format, strict, rule, 'note:Prefer the original'] },
    { id: 'bcdefghijkl', at: 150, feedbackAt: 149, vote: 'meh', why: [rule], watched: 80 },
    { id: 'cdefghijklm', at: 150, feedbackAt: 151, vote: 'meh', why: [format, strict, 'format:shorts', 'strict:format:shorts'] },
  ];
  const { box, state } = harness(old);
  await Promise.all([box.removePreviewRule(format), box.removePreviewRule(rule)]);
  const merged = box.mergeHistory(state.history, old);
  const rows = Array.from(merged, item => JSON.parse(JSON.stringify(item)));
  assert.deepEqual(rows[0].why, [format, 'note:Prefer the original']);
  assert.equal(rows[1].vote, 'hide');
  assert.equal(rows[1].watched, 80);
  assert.deepEqual(rows[2].why, [format, 'format:shorts', 'strict:format:shorts']);
  assert.ok(rows.every((h, i) => h.feedbackAt > old[i].feedbackAt && h.at === old[i].at));
  await assert.rejects(box.removePreviewRule('note:invalid'));
});

test('rolling watch history retains explicit exclusions and undos across devices', () => {
  const { box } = harness();
  const old = [{ id: 'hidden', vote: 'hide', feedbackAt: 1, at: 1 }, { id: 'undo', feedbackAt: 2, at: 2 }];
  const watches = Array.from({ length: 3050 }, (_, i) => ({ id: String(10 + i), at: 10 + i, watched: 10 }));
  const merged = box.mergeHistory(old, watches);
  assert.equal(merged.length, 3002);
  assert.equal(merged[0].vote, 'hide');
  assert.equal(merged[1].id, 'undo');
});

test('visual corrections survive sync, preserve other rules and undo independently of watch progress', async () => {
  const { box, state, send } = harness();
  const a = 'Red arrows', b = 'Monster faces';
  const id = 'abcdefghijk', source = 'sourceref01';
  const sampleKey = 'a'.repeat(64);
  const thumbnail = 'https://i.ytimg.com/vi/' + id + '/hq720.jpg';
  state.history.push({id:source, vote:'meh', why:['visual:'+a, 'visual:'+b], at:100});
  const row = rule => ({id, thumbnail, rule, sampleKey, type:'visual', at:Date.now(), profile:'default', reason:'Concrete cue.'});
  await Promise.all([box.recordHiddenReview([row(a)]), box.recordHiddenReview([row(b)])]);
  assert.equal(state.mytubeHiddenReview.length, 2);
  const change = (rule, mode, expectedAt=0, extra={}) => box.correctHiddenThumbnail({...row(rule), mode, expectedAt, ...extra});
  const one = await change(a, 'similar', 0, {note:'Diagrams are fine'});
  await change(b, 'video');
  const snapshot = structuredClone(state.history);
  const active = box.mytubeVisualRules(snapshot);
  assert.equal(active.find(r => r.text === a).exceptions[0].sampleKey, sampleKey);
  assert.equal(active.find(r => r.text === b).exceptions, undefined);
  const video = box.mytubeVisualCorrection(state.history, id, b);
  const upgraded = await change(b, 'similar', video.at, {note:'Illustrations are okay'});
  await change(b, 'undo', upgraded.at); // A fresh page has no in-memory undo stack.
  assert.equal(box.mytubeVisualCorrection(state.history, id, b).mode, 'video');
  await assert.rejects(change(a, 'video', 0), /changed/);
  await assert.rejects(change(a, 'video', one.at, {sampleKey:'b'.repeat(64)}), /thumbnail changed/);
  await send('watch', Date.now(), {seconds:30});
  await change(a, 'undo', one.at, {previous:one.previous});
  for (const merged of [box.mergeHistory(snapshot,state.history), box.mergeHistory(state.history,snapshot)]) {
    assert.equal(box.mytubeVisualCorrection(merged, id, a).mode, 'clear');
    assert.equal(box.mytubeVisualCorrection(merged, id, b).mode, 'video');
    assert.equal(merged.find(h => h.id === id).watched, 30);
    assert.equal(box.mytubeVisualRules(merged).find(r => r.text === a).exceptions, undefined);
  }
  state.mytubeHiddenReview = [];
  const saved = box.mytubeVisualCorrection(state.history, id, b);
  await change(b, 'undo', saved.at);
  assert.equal(box.mytubeVisualCorrection(state.history, id, b).mode, 'clear');
  assert.ok(box.mytubeVisualRules(state.history).some(r => r.text === b));
});

test('review limits retain visual decisions amid feed-only hides without fabricating prior evidence', () => {
  const { box } = harness();
  const now = Date.now();
  const legacy = {id:'oldsample01',type:'visual',rule:'Red arrow',at:now - 10000};
  const feed = Array.from({length:250}, (_,i)=>({id:String(i).padStart(11,'0'),at:now-i,type:'feed',reason:'Channel cap'}));
  const journal = box.mergeHiddenReview([], [legacy,...feed,{...legacy,id:'staleship01',at:now - 31*86400000}], now);
  assert.equal(journal.length, 150);
  assert.equal(journal.find(r => r.id === legacy.id).reason, '');
  assert.ok(!journal.some(r => r.id === 'staleship01'));
});

test('an inline correction uses the worker match before the journal write and rejects a replaced image', async () => {
  const { box, state } = harness();
  const id = 'abcdefghijk', rule = 'Bright arrows', sampleKey = 'a'.repeat(64);
  const thumbnail = 'https://i.ytimg.com/vi/' + id + '/hq720.jpg';
  const hit = { id, match:rule, title:'A diagram', thumbnail, sampleKey, until:Date.now()+3600000 };
  state.history.push({ id:'example0001', vote:'meh', why:['visual:'+rule], at:200 });
  state.mytubeVisualHits = { profile:'default', scope:JSON.stringify(box.mytubeVisualRules(state.history)), hits:[hit] };
  box.mytubeLoad = async () => ({ enabled:true, recs:{ enabled:true, ai:{ profile:'default', visualEnabled:true } } });
  const msg = { id, rule, sampleKey, thumbnail, profile:'default', mode:'similar', expectedAt:0 };
  await assert.rejects(box.correctHiddenThumbnail({ ...msg, profile:'other' }, true), /settings changed/);
  await assert.rejects(box.correctHiddenThumbnail({ ...msg, sampleKey:'b'.repeat(64) }, true), /thumbnail changed/);
  const saved = await box.correctHiddenThumbnail(msg, true);
  assert.equal(box.mytubeVisualCorrection(state.history, id, rule).sampleKey, sampleKey);
  assert.equal(state.history.find(h => h.id === id).title, 'A diagram');
  await box.correctHiddenThumbnail({ ...msg, mode:'undo', expectedAt:saved.at }, true);
  assert.equal(box.mytubeVisualCorrection(state.history, id, rule).mode, 'clear');
});

test('visual rules keep the displayed rendition and undo travels with its reference', async () => {
  const { box, state, send } = harness();
  const id = 'abcdefghijk';
  const thumb = 'https://i.ytimg.com/vi_webp/' + id + '/hq720_custom_2.webp?sqp=abc&rs=sig';
  const reason = box.mytubeVisualRule('  Open mouths   with red arrows  ');
  const saved = await send('feedback', 100, { vote: 'meh', why: [reason], visualThumbnail: thumb + '&tracking=1' });
  assert.equal(saved.ok, true);
  await send('watch', 110, { seconds: 45 });
  const old = structuredClone(state.history);
  assert.equal(old[0].visualThumbnail, thumb);
  const rules = h => JSON.parse(JSON.stringify(box.mytubeVisualRules(h)));
  assert.deepEqual(rules(old), [{ text: 'Open mouths with red arrows', videoId: id, thumbnail: thumb }]);
  assert.deepEqual(rules([{ ...old[0], why: ['presentation:thumbnail', 'note:Open mouths with red arrows'] }]), []);
  for (const url of [thumb.replace('i.ytimg.com','example.org'), thumb.replace(id, '12345678901'),
    thumb.replace('https://','http://'), thumb.replace('vi_webp', 'different'), thumb.replace('https://','https://name@')]) {
    assert.equal(box.mytubeThumbnailUrl(url, id), '');
  }
  await box.removePreviewRule(reason);
  for (const merged of [box.mergeHistory(state.history, old), box.mergeHistory(old, state.history)]) {
    assert.deepEqual(rules(merged), []);
    assert.equal(merged[0].visualThumbnail, undefined);
    assert.equal(merged[0].watched, 45);
  }
});
