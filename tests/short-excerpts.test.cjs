const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const box = vm.createContext({});
for (const file of ['registry.js', 'settings.js', 'recs.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8'), box);
}
const engine = vm.runInContext('MYTUBE_RECS', box);
const recs = box.mytubeDefaults().recs;
const card = { id: 'candidate', duration: 54, channelKey: '@another', views: 84000 };

function decide(candidate, cfg = recs, history = []) {
  const p = engine.buildProfile(history);
  const result = engine.scoreWith(cfg, candidate, 'home', p);
  return engine.feedDecision(cfg, result, 'home', candidate, p.decisions[candidate.id]);
}

test('Focused recognizes short excerpts across subjects and languages', () => {
  for (const title of ['A podcast clip worth remembering', 'The singer walks out | Clip',
    'Movie CLIP – The final train', 'Town Derby match highlights', 'Отрывок из старого мультфильма',
    'Редкий фрагмент интервью', 'A surprise in the studio #clips']) {
    const result = decide({ ...card, title });
    assert.equal(result.state, 'hide', title);
    assert.match(result.note, /short excerpt/i);
  }
});

test('a short runtime, the word clip, or the Shorts format alone do not identify an excerpt', () => {
  for (const title of ['A paper clip keeps it level', 'How to cut a movie clip',
    'How I made my first clock', 'Scene from Hamlet explained', 'A surprise in the studio #shorts',
    'Мой первый клип', 'Разбор: фрагмент фильма', 'Сцена изменилась за ночь']) {
    assert.equal(decide({ ...card, title, views: 1, short: true }).state, '', title);
  }
  const candidate = { ...card, title: 'The producer walks out | Podcast clip' };
  for (const extra of [{ duration: 121 }, { duration: null }, { live: true }, { upcoming: true }, { subscribed: true }]) {
    assert.equal(decide({ ...candidate, ...extra }).state, '');
  }
  assert.equal(decide(candidate, { ...recs, reduceClips: false }).state, '');
  assert.equal(decide(candidate, { ...recs, interests: ['producer'] }).state, '');
});

test('explicit excerpt feedback follows the format and can learn even with the default clip filter off', () => {
  const cfg = { ...recs, reduceClips: false, rules: [] };
  const feedback = id => ({ id, title: 'Saturn at dawn | Podcast clip', key: '@astronomer', vote: 'meh',
    why: ['format:excerpt'], at: Date.now() });
  const repeated = [feedback('a'), feedback('b')];
  const candidate = { ...card, title: 'Town Derby match highlights' };
  assert.match(decide(candidate, cfg, repeated).note, /show fewer.*Short excerpts/i);
  assert.equal(decide(candidate, cfg, repeated).state, 'hide');
  assert.equal(decide({ ...candidate, title: 'Saturn at dawn', channelKey: '@astronomer' }, cfg, repeated).state, '');
  const strict = { ...feedback('a'), why: ['format:excerpt', 'strict:format:excerpt'] };
  const personal = { ...cfg, filterMode: 'balanced', learn: { enabled: false } };
  assert.match(decide({ ...candidate, subscribed: true }, personal, [strict]).note, /hidden format.*Short excerpts/i);
  assert.equal(decide(candidate, personal, [strict, { ...feedback('candidate'), vote: 'want', why: [] }]).state, '');
});
