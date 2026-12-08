const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const box = vm.createContext({});
for (const name of ['registry', 'settings', 'recs']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src', name + '.js'), 'utf8'), box);
}
const engine = vm.runInContext('MYTUBE_RECS', box);
const less = vm.runInContext('MYTUBE_LESS_SIMILAR', box);
const cfg = {...box.mytubeDefaults().recs, rules:[], reduceClips:false};
const now = Date.now();
const skip = {id:'other', title:'Family Guy visits the lighthouse', duration:57, key:'@clips', vote:'hide', feedbackAt:now};
const candidate = {id:'card', title:'An afternoon #familyguy', duration:57, channelKey:'@another'};
function score(history, card = candidate, settings = cfg) {
  return engine.scoreWith(settings, card, 'home', engine.buildProfile(history));
}

test('plain and historical skips train incrementally, a stronger choice weighs more, old feedback and Undo fade or remove it', () => {
  const historical = {...skip, vote:'meh', why:[]};
  const another = {...skip, id:'second', title:'Family-Guy on tour'};
  const first = score([historical]);
  assert.equal(first.ctx.skipSimilarityPenalty, 8);
  assert.equal(first.ctx.similarSkipId, skip.id);
  assert.equal(first.total, -8);
  assert.equal(score([skip, another]).total, -16);
  assert.equal(score([skip, {...another, vote:''}]).total, -8);
  assert.equal(score([{...skip, vote:'meh', why:[less]}]).total, -24);
  const aged = {...skip, at:now, feedbackAt:now - 90 * 86400000};
  assert.equal(score([aged]).total, -4);
  assert.equal(score(Array.from({length:20},(_,i) => ({...skip,id:'skip' + i}))).total, -60);
  const rearranged = {title:'Lighthouse research near a lunar base'};
  assert.ok(score([{...skip, title:'Lunar engineering at the lighthouse'}], rearranged).total < 0);
});

test('duration, channel, filler words, snoozes and thumbnail-only dislikes do not imply topic similarity', () => {
  const strong = {...skip, vote:'meh', why:[less]};
  for (const row of [
    {...skip,vote:'seen'}, {...skip,vote:'repeat'}, {...skip,vote:'later'},
    {...skip,vote:'meh',why:['notnow']}, {...skip,vote:'meh',why:['seen']},
    {...skip,vote:'meh',why:['visual:Neon text']}, {...skip,vote:'meh',why:['format:interview']},
  ]) assert.equal(score([row]).ctx.skipSimilarityPenalty, 0);
  for (const title of ['A family reunion', 'How to chart tides', 'Superfamilyguyton visits Paris']) {
    assert.equal(score([skip, strong], {title,duration:57,channelKey:skip.key}).total, 0);
  }
  const clips = ['Bertie the gardener | Podcast clip', 'Antarctic expedition | Movie clip'].map((title,i) => ({...skip,id:'v'+i,title}));
  assert.equal(score(clips.slice(0,1), {title:'The missing camera | TV clip',duration:57}).total, 0);
  assert.ok(score(clips, {title:'The missing camera | TV clip',duration:57}).total < 0);
  assert.equal(score(clips, {title:'A complete short film',duration:57}).total, 0);
  assert.equal(score(clips, {title:'Podcast: coastal birds',duration:3600}).total, 0);
});

test('positive choices and viewing history counter soft feedback, per-video Want wins and learning can be disabled', () => {
  const positive = {...skip,id:'liked',title:'Family Guy in space',vote:'want'};
  assert.equal(score([skip, positive]).ctx.skipSimilarityPenalty, 0);
  const opened = {...positive,vote:'',openedAt:now};
  assert.ok(score([skip, opened]).ctx.skipSimilarityPenalty < score([skip]).ctx.skipSimilarityPenalty);
  assert.equal(score([skip, {...positive,id:candidate.id}]).ctx.skipSimilarityPenalty, 0);
  assert.equal(score([skip, {...skip,id:'strong',vote:'meh',why:[less]}],candidate,{...cfg,learn:{enabled:false}}).total, 0);
  assert.equal(score([{...skip,tags:['interesting']}]).ctx.skipSimilarityPenalty, 0);
});

test('a soft match is explained when it causes a discovery or score hide and does not override explicit promotion', () => {
  const p = engine.buildProfile([skip]);
  const result = engine.scoreWith(cfg,candidate,'home',p);
  const decide = (settings, res, mix) => engine.feedDecision(settings,res,'home',candidate,null,'',mix);
  assert.equal(decide(cfg,result,null).state,'');
  const gated = decide(cfg,result,engine.newMix());
  assert.equal(gated.state,'hide');
  assert.match(gated.note,/Similar to skipped videos.*Family Guy/);
  assert.match(decide({...cfg,hideBelow:-5},result,null).note,/Similar to skipped videos/);
  const promoted = {...cfg,rules:[{enabled:true,name:'My rule',when:[],score:45}]};
  assert.equal(decide(promoted,engine.scoreWith(promoted,candidate,'home',p),engine.newMix()).state,'');
});
