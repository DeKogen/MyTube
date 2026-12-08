const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const box = vm.createContext({});
for (const file of ['registry.js', 'settings.js', 'recs.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8'), box);
}
const build = vm.runInContext('MYTUBE_RECS.buildProfile', box);
const recs = box.mytubeDefaults().recs;
const now = Date.now();
const day = 86400000;
const row = (overrides = {}) => ({ id: 'clip', title: 'Sound design', key: '@channel',
  watched: 0, duration: 600, at: now, ...overrides });
const recent = rows => box.mytubeRecentPreferences(rows, recs, new Date(now));

test('ordinary and legacy skips are weak AI examples, while seen and temporary dispositions are neutral', () => {
  const rows = ['seen', 'later', 'repeat', 'hide', 'meh'].map(vote => row({ id: vote, vote }));
  const p = build(rows);
  for (const h of rows) assert.equal(p.decisions[h.id].hide, true);
  assert.equal(p.votes.meh, 'hide');
  assert.equal(Object.keys(p.channels).length, 0);
  assert.equal(Object.keys(p.terms).length + Object.keys(p.regret).length, 0);
  assert.equal(recent(rows.slice(0, 3)).dislikedExamples.length, 0);
  for (const h of rows.slice(3)) assert.deepEqual(Array.from(recent([h]).dislikedExamples[0].tags), ['Skipped in the feed']);
  const played = build([row({ vote: 'seen', watched: 500 })]);
  assert.ok(Math.abs(played.channels['@channel'].completion - 500 / 600) < 1e-10);
});

test('old contextual reasons use the feedback time, expire at the boundary and leave later watches intact', () => {
  const notNow = row({ vote: 'meh', why: ['notnow'], at: now + day, feedbackAt: now });
  assert.equal(box.mytubeCardDecision(notNow, now).vote, 'later');
  assert.equal(box.mytubeCardDecision(notNow, now).until, now + day);
  assert.equal(box.mytubeCardDecision(notNow, now + day).vote, '');
  const repeated = row({ vote: 'meh', why: ['repeat'] });
  assert.equal(box.mytubeCardDecision(repeated, now).until, now + 7 * day);
  assert.equal(box.mytubeCardDecision({ ...repeated, snoozeUntil: now + 100 }, now + 100).hide, false);
  assert.equal(box.mytubeCardDecision(row({ vote: 'meh', why: ['seen', 'repeat'] }), now).vote, 'seen');
  const mixed = row({ vote: 'meh', why: ['notnow', 'offtopic'] });
  assert.deepEqual(Array.from(box.mytubeCardDecision(mixed, now).why), ['offtopic']);
  assert.equal(recent([mixed]).dislikedExamples[0].tags[0], 'not my topic');
});

test('custom reasons train only the intended signal, including a zero-weight reason', () => {
  const defs = [
    { id: 'top', label: 'topic', weight: -2, words: true },
    { id: 'craft', label: 'poor editing', weight: -2, words: false },
    { id: 'neutral', label: 'already queued', weight: 0, words: true },
  ];
  const cases = ['top', 'craft', 'neutral'].map(reason => row({ vote: 'meh', why: [reason] }));
  for (const [i, h] of cases.entries()) {
    const p = build([h], [], defs);
    assert.equal(Boolean(p.channels['@channel']), i === 1);
    assert.equal(Boolean(p.regret.sound), i === 0);
    const pref = box.mytubeRecentPreferences([h], { tags: [], cardTags: defs }, new Date(now));
    assert.equal(pref.dislikedExamples.length, i === 0 ? 1 : 0);
    assert.equal(p.decisions.clip.hide, true);
  }
});

test('several independent opens give a weaker topic signal than finishing or explicitly wanting the same cards', () => {
  const opens = Array.from({ length: 4 }, (_, i) => row({ id: 'clip' + i, openedAt: now, duration: i ? 600 : 0 }));
  const p = build(opens);
  assert.equal(Object.keys(build(opens.slice(0, 1)).terms).length, 0);
  assert.ok(p.terms.sound.w > 0);
  assert.ok(p.terms.sound.w < build(opens.map(h => ({ ...h, watched: 600 }))).terms.sound.w);
  assert.ok(p.terms.sound.w < build(opens.map(h => ({ ...h, vote: 'want' }))).terms.sound.w);
  assert.equal(Object.keys(p.regret).length + Object.keys(p.channels).length, 0);
  assert.equal(recent(opens).likedExamples.length + recent(opens).recentWatchCount, 0);
});

test('post-watch judgements and old verdicts take precedence in AI examples', () => {
  const h = row({ vote: 'meh', why: ['offtopic'], verdict: 'worth', watched: 600 });
  const p = recent([h]);
  assert.deepEqual(Array.from(p.likedExamples[0].tags), ['interesting']);
  assert.equal(p.dislikedExamples.length, 0);
  const expired = row({ vote: 'later', at: now - 2 * day, duration: 0 });
  assert.equal(build([expired]).votes.clip, undefined);
  assert.equal(recent([expired]).likedExamples.length, 0);
});

const scoreWith = vm.runInContext('MYTUBE_RECS.scoreWith', box);
function scoreCard(profile, title, card = {}, learn = true) {
  return scoreWith({ ...recs, learn: { enabled: learn }, rules: [] }, { title, ...card }, 'home', profile);
}

test('format feedback targets the selected format without learning its channel or topic', () => {
  const h = row({ vote: 'meh', title: 'An unexpected night at the telescope', why: ['format:reaction'] });
  const p = build([h]);
  assert.equal(Object.keys(p.channels).length + Object.keys(p.regret).length, 0);
  assert.equal(scoreCard(p, 'The eclipse from my telescope', { channelKey: h.key }).total, 0);
  const matching = scoreCard(p, 'Astronomer reacts to an eclipse');
  assert.equal(matching.total, -20);
  assert.match(matching.why[0], /reactions/i);
  assert.equal(scoreCard(p, 'Реакция на первый трейлер').total, -20);
  assert.equal(scoreCard(p, 'The chemical reaction behind fireworks').total, 0);
  assert.equal(scoreCard(p, 'Astronomer reacts to an eclipse', {}, false).total, 0);
  const old = build([{ ...h, at: now, feedbackAt: now - 90 * day }]);
  assert.equal(scoreCard(old, 'Astronomer reacts to an eclipse').total, -10);
});

test('strict formats apply across channels with learning off and allow an explicit exception', () => {
  const h = row({ vote: 'meh', why: ['format:shorts', 'strict:format:shorts', 'format:livestream'] });
  const p = build([h]);
  assert.equal(scoreCard(p, 'A field recording', { short: true }, false).ctx.hiddenFormat, 'Shorts');
  assert.equal(scoreCard(p, 'A field recording', { live: true }).ctx.hiddenFormat, undefined);
  assert.equal(scoreCard(p, 'A short field recording', { duration: 40 }).total, 0);
  const exception = build([h, row({ id: 'wanted', vote: 'want' })]);
  assert.equal(scoreCard(exception, 'A field recording', { short: true, id: 'wanted' }).ctx.hiddenFormat, undefined);
  const undone = build([{ ...h, vote: '', why: [] }]);
  assert.equal(scoreCard(undone, 'A field recording', { short: true }).total, 0);
  assert.deepEqual(Array.from(box.mytubeHiddenFormats(['strict:format:shorts'])), []);
});

test('presentation feedback matches title cues without inferring a thumbnail from its topic', () => {
  const h = row({ vote: 'meh', why: ['presentation:spoiler', 'presentation:sensational-title', 'presentation:thumbnail',
    box.mytubeSkipNote('  Please avoid   graphic images.  ')] });
  const p = build([h]);
  assert.equal(scoreCard(p, 'A spoiler-free review').total, 0);
  assert.equal(scoreCard(p, 'Обзор без спойлеров').total, 0);
  assert.equal(scoreCard(p, 'Обзор: спойлеры').total, -20);
  assert.equal(scoreCard(p, 'It finally happened!!').total, -20);
  assert.equal(scoreCard(p, 'Sound design', { channelKey: h.key }).total, 0);
  const pref = recent([h]);
  assert.equal(pref.dislikedExamples.length, 0);
  assert.equal(pref.skipPreferences[0].note, 'Please avoid graphic images.');
  assert.ok(pref.skipPreferences[0].reasons.includes('Thumbnails'));
  assert.equal(pref.skipPreferences[0].title, undefined);
  assert.equal(box.mytubeSkipNote('a'.repeat(1000)).length, 165);
  assert.equal(box.mytubeSkipNote('   '), '');
  assert.equal(recent([{ ...h, feedbackAt: now - 32 * day }]).skipPreferences.length, 0);
});

test('format matching uses labels or specific title cues for an English or Russian feed', () => {
  const detect = title => Array.from(box.mytubeDetectedSkipReasons({ title }));
  for (const [title, slug] of [
    ['The telescope [Podcast]', 'podcast'], ['Космос | Подкаст №42', 'podcast'],
    ['An interview with a pilot', 'interview'], ['Интервью с пилотом', 'interview'],
    ['Docker Tutorial', 'tutorial'], ['Как настроить сервер', 'tutorial'],
    ['Bloopers – Clip compilation', 'compilation'], ['Подборка старых клипов', 'compilation'],
    ['Night sky (Livestream)', 'livestream'], ['Ночное небо | Прямой эфир', 'livestream'],
  ]) assert.ok(detect(title).includes('format:' + slug), title);
  for (const title of ['Podcast microphones compared', 'Interview prep tips', 'Debugging slow compilation', 'A chain reaction']) {
    assert.deepEqual(detect(title), []);
  }
});

test('notes are bounded and separate from title learning, including after six different preferences', () => {
  const rows = Array.from({ length: 8 }, (_, i) => row({ id: 'note' + i, at: now - i,
    vote: 'meh', why: ['note:' + i + 'a'.repeat(300)] }));
  const pref = recent(rows);
  assert.equal(pref.skipPreferences.length, 6);
  assert.ok(pref.skipPreferences.every(p => p.note.length === 160 && p.reasons.length === 0));
  assert.equal(pref.dislikedExamples.length, 0);
  assert.equal(Object.keys(build(rows).regret).length, 0);
});

test('explicit title phrases use literal Unicode boundaries and never generalize to the channel', () => {
  assert.equal(box.mytubeHiddenTitle('  Celebrity   GOSSIP '), 'hide-title:celebrity gossip');
  assert.equal(box.mytubeHiddenTitle(''), '');
  const p = build(['WAR', 'C++', 'игра', 'celebrity gossip', '[ads]'].map((phrase, i) =>
    row({ id: 'r' + i, vote: 'meh', why: [box.mytubeHiddenTitle(phrase)] })));
  const hit = title => scoreCard(p, title, { channelKey: '@channel' }, false).ctx.hiddenTitle;
  assert.equal(hit('History of WAR.'), 'war');
  assert.equal(hit('Software tools'), undefined);
  assert.equal(hit('Celebrity   Gossip today'), 'celebrity gossip');
  assert.equal(hit('C++ basics'), 'c++');
  assert.equal(hit('C basics'), undefined);
  assert.equal(hit('[ADS] explained'), '[ads]');
  assert.equal(hit('Игра года'), 'игра');
  assert.equal(hit('Так играют дети'), undefined);
  assert.equal(hit('A long story about cinema'), undefined);
  assert.equal(Object.keys(p.skipWeights).length + Object.keys(p.regret).length + Object.keys(p.channels).length, 0);
});

const engine = vm.runInContext('MYTUBE_RECS', box);
function decisionFor(p, c, cfg = recs, page = 'home', mix = null) {
  const result = scoreWith(cfg, c, page, p);
  return engine.feedDecision(cfg, result, page, c, p.decisions[c.id], '', mix);
}

test('upgrading preserves tuned rules, exploration and the selected filtering mode', () => {
  const old = { version:14, recs:{hideBelow:-67, explore:83, onlyPositive:{home:false}, rules:[]} };
  const migrated = box.mytubeMerge(old).recs;
  assert.equal(migrated.filterMode, 'focused');
  assert.equal(migrated.reduceClips, true);
  assert.deepEqual([migrated.hideBelow,migrated.explore,migrated.onlyPositive.home,migrated.rules.length], [-67,83,false,0]);
  assert.equal(box.mytubeMerge({ recs:{filterMode:'balanced',reduceClips:false} }).recs.filterMode,'balanced');
  assert.equal(box.mytubeMerge({ recs:{reduceClips:false} }).recs.reduceClips,false);
});

test('Focused Home uses explicit topic, repeated format and channel feedback', () => {
  const dislike = row({id:'negative',vote:'meh',why:['offtopic'],title:'Celebrity gossip about a reunion'});
  const card = {id:'candidate',title:'Celebrity gossip this month',channelKey:'@other'};
  const p = build([dislike]);
  assert.match(decisionFor(p,card).note,/Disliked topic/);
  assert.equal(decisionFor(p,card).state,'hide');
  for (const vote of ['seen','later','repeat','hide','meh']) {
    assert.equal(decisionFor(build([{...dislike,vote,why:[]}]),card).state,'');
  }
  assert.equal(decisionFor(p,card,recs,'search').state,'dim');
  assert.equal(decisionFor(p,card,{...recs,filterMode:'balanced'}).state,'dim');
  assert.equal(decisionFor(p,{...card,title:'Celebrity stargazing evening'}).state,'');
  const format = row({id:'f1',vote:'meh',why:['format:reaction']});
  const repeated = build([format,{...format,id:'f2'}]);
  const react = {...card,title:'Astronomer reacts to an eclipse'};
  assert.equal(decisionFor(build([format]),react).state,'dim');
  assert.match(decisionFor(repeated,react).note,/Repeated.*Reactions/i);
  assert.equal(decisionFor(repeated,react).state,'hide');
  assert.equal(decisionFor(repeated,react,{...recs,filterMode:'balanced'}).state,'dim');
  const channelTag = row({id:'c1',vote:'meh',why:['slop']});
  const source = build([channelTag,{...channelTag,id:'c2'}]);
  assert.match(decisionFor(source,{...card,channelKey:channelTag.key}).note,/channel feedback/);
  assert.equal(decisionFor(source,card).state,'');
});

test('a short excerpt or low-view edit needs a matching label, an unfamiliar channel and Focused Home', () => {
  const p = build([]), card = {id:'test',title:'Valorant 1v3 clutch',duration:28,channelKey:'@new'};
  assert.equal(decisionFor(p,card).state,'hide');
  assert.match(decisionFor(p,card).note,/gameplay clip/i);
  const edit = {...card,title:'Cartoon #edit',views:108};
  assert.match(decisionFor(p,edit).note,/108 views/);
  for (const c of [{...card,title:'Valorant guide: win a clutch'}, {...card,title:'CS2 clutch meme'}, {...card,subscribed:true},
    {...edit,title:'Small documentary'}, {...edit,duration:121}, {...edit,views:null}, {...edit,views:1001},
    {...edit,channelKey:''}]) assert.equal(decisionFor(p,c).state,'',c.title);
  assert.equal(decisionFor(p,edit,{...recs,reduceClips:false}).state,'');
  assert.equal(decisionFor(p,edit,{...recs,filterMode:'balanced'}).state,'');
  assert.equal(decisionFor(p,edit,recs,'subs').state,'');
  const known = build([row({key:'@new',watched:60})]);
  assert.equal(decisionFor(known,edit).state,'');
  assert.equal(decisionFor(p,edit,{...recs,interests:['cartoon']}).state,'');
  assert.equal(decisionFor(build([row({id:'test',vote:'want'})]),edit).state,'');
});

test('uncertain title keywords and neutral exploration use the displayed Home feed as their budget', () => {
  const p = build([row({id:'p1',vote:'want',title:'Volcanic glaciers'}),row({id:'p2',vote:'want',title:'Classical harmonies'})]);
  const split = {id:'other',title:'Volcanic harmonies',channelKey:'@other'};
  assert.equal(engine.gateReady(recs,p,'home'),true);
  assert.equal(engine.gateReady({...recs,filterMode:'balanced'},p,'home'),false);
  assert.equal(engine.gateReady(recs,build([]),'home'),false);
  const only = {...recs,explore:0};
  assert.equal(decisionFor(p,split,only,'home',engine.newMix()).state,'hide');
  assert.equal(decisionFor(p,{...split,title:'Volcanic glaciers revisited'},only,'home',engine.newMix()).state,'');
  const positiveRule = {enabled:true,name:'My rule',when:[{key:'title',op:'contains',value:'harmonies'}],score:5};
  assert.equal(decisionFor(p,split,{...only,rules:[...only.rules,positiveRule]},'home',engine.newMix()).state,'');
  function neutrals(mode) {
    const cfg = {...recs,filterMode:mode}, mix = engine.newMix();
    return Array.from({length:20},(_,i)=>decisionFor(p,{title:'Neutral',id:'n'+i,channelKey:'@n'+i},cfg,'home',mix))
      .filter(x=>x.state!=='hide').length;
  }
  assert.equal(neutrals('focused'),1);
  assert.equal(neutrals('balanced'),7);
  const negative = {...recs,channels:{'@other':{boost:-5}}};
  assert.equal(decisionFor(p,{...split,title:'Neutral'},negative,'home',engine.newMix()).state,'hide');
});

test('direct wants override low scores and channel caps, and channel blocks survive custom scores', () => {
  const card = {id:'candidate',title:'Always allow',channelKey:'@blocked'};
  const cfg = {...recs,channels:{'@blocked':{name:'Blocked',boost:-1000}},
    rules:[{enabled:true,name:'Test override',when:[],score:1500}]};
  assert.match(decisionFor(build([]),card,cfg).note,/Blocked channel/);
  const p = build([row({id:'candidate',vote:'want'})]);
  const negative = {...cfg,rules:[],explore:0};
  assert.equal(decisionFor(p,card,negative,'home',engine.newMix()).state,'');
});

test('explicit topic feedback follows short words and joined names across channels', () => {
  const cfg = {...recs, rules:[], reduceClips:false};
  const example = row({id:'first', vote:'meh', why:['offtopic'], title:'Family Guy: the lighthouse'});
  const profile = build([example]);
  for (const title of ['Family Guy saves the day', 'An interview #familyguy', 'FAMILY-GUY on TV', 'An evening with FamilyGuy']) {
    const result = decisionFor(profile, {title, channelKey:'@another'}, cfg);
    assert.equal(result.state, 'hide', title);
    assert.match(result.note, /Disliked topic/i);
  }
  for (const title of ['The family reunion', 'One guy explains interstellar space', 'Superfamilyguying']) {
    assert.equal(decisionFor(profile, {title}, cfg).state, '', title);
  }
  const one = row({id:'single1', vote:'meh', why:['offtopic'], title:'Гриффины: безумная поездка'});
  const two = {...one, id:'single2', title:'Гриффины: торговый центр'};
  const card = {id:'candidate', title:'Гриффины переходят дорогу'};
  assert.equal(decisionFor(build([one]),card,cfg).state, '');
  assert.match(decisionFor(build([one,two]),card,cfg).note,/Гриффины/u);
  assert.equal(decisionFor(build([one,two,row({id:'candidate',vote:'want'})]),card,cfg).state, '');
  assert.equal(decisionFor(profile, {title:'Family Guy saves the day'}, {...cfg,learn:{enabled:false}}).state, '');
});

test('repeated skips dim similar cards and can suggest a separate explicit topic block', () => {
  const cfg = {...recs, rules:[], reduceClips:false};
  const sample = row({id:'s1', vote:'hide', title:'Family Guy: the lighthouse'});
  const learn = rows => engine._.namedTopicMatch(build(rows).namedEvidence, 'Family Guy: a submarine', true);
  const second = {...sample,id:'s2',title:'A new job #familyguy'};
  assert.equal(learn([sample]), '');
  assert.equal(learn([sample,second]), 'Family Guy');
  assert.equal(decisionFor(build([sample,second]), {title:'Family Guy: an eclipse'}, cfg).state,'dim');
  for (const vote of ['seen','later','repeat','want','']) assert.equal(learn([sample,{...second,vote}]), '');
  const undo = {...second,vote:'',why:[]};
  assert.equal(learn([sample,undo]), '');
  const old = {...sample,at:now - 100*day};
  assert.equal(learn([old,second]), '');
});

test('explicit avoid and hard title phrases recognize only whole alternate spellings and respect user overrides', () => {
  const title = 'The lighthouse #FamilyGuy';
  const promote = {enabled:true,name:'Always high score',score:200,when:[]};
  for (const phrase of ['Family Guy','FamilyGuy','#FamilyGuy','Family-Guy']) {
    const cfg = {...recs,avoid:[phrase],rules:[...recs.rules,promote]};
    const p = build([]);
    for (const candidate of [title,'Evening with Family Guy','Family-Guy at the circus']) {
      assert.match(decisionFor(p,{title:candidate},cfg).note,/On your avoid list/);
    }
    assert.equal(decisionFor(p,{title:'Family Guyton writes books'},cfg).state,'');
    assert.equal(decisionFor(p,{title}, {...cfg,rules:[promote]}).state,'');
    assert.equal(decisionFor(p,{title}, {...cfg,filterMode:'balanced'}).state,'');
    assert.equal(decisionFor(build([row({id:'w',vote:'want'})]),{id:'w',title},cfg).state,'');
  }
  const p = build([row({vote:'meh',why:[box.mytubeHiddenTitle('Family Guy')]})]);
  assert.equal(scoreCard(p,title,{},false).ctx.hiddenTitle,'family guy');
  assert.equal(scoreCard(p,'Superfamilyguying',{},false).ctx.hiddenTitle,undefined);
});
