// The journal stays on this device. Corrections live with the video's history
// and have their own clocks so a later play or skip cannot overwrite them.
const REVIEW_LIMIT = 150;
const REVIEW_AGE = 30 * 86400000;
let reviewQueue = Promise.resolve();
let reviewMigration;

function withReviewWrite(operation) {
  const result = reviewQueue.then(operation);
  reviewQueue = result.catch(() => {});
  return result;
}

function mergeHiddenReview(current, incoming, now) {
  const clean = (s, size) => typeof s === 'string' ? s.replace(/\s+/gu, ' ').trim().slice(0, size) : '';
  const records = new Map();
  for (const item of [...current, ...incoming]) {
    if (!item || typeof item.id !== 'string' || !/^[\w-]{11}$/.test(item.id) ||
      !['visual','feed'].includes(item.type) || !Number.isSafeInteger(item.at) || item.at < now - REVIEW_AGE) continue;
    const rule = item.type === 'visual' ? mytubeFeedbackText(item.rule) : '';
    if (item.type === 'visual' && !rule) continue;
    const profile = typeof item.profile === 'string' && MYTUBE_AI_PROFILE.test(item.profile) ? item.profile : '';
    const thumbnail = mytubeThumbnailKey(item.thumbnail, item.id);
    const entry = { type: item.type, id: item.id, rule, reason: clean(item.reason, 500), profile,
      thumbnail, title: clean(item.title, 300), channel: clean(item.channel, 160), at: Math.min(now, item.at) };
    if (/^[a-f0-9]{64}$/.test(item.sampleKey || '')) entry.sampleKey = item.sampleKey;
    const key = JSON.stringify([profile, entry.type, entry.id, rule, entry.type === 'visual' ? thumbnail : '', entry.sampleKey || '']);
    const old = records.get(key);
    if (!old || entry.at >= old.at) {
      if (old) {
        for (const field of ['title','channel','thumbnail']) if (!entry[field]) entry[field] = old[field];
        // Preserve richer metadata only when we know it describes the same image.
        if (entry.type === 'visual') entry.reason ||= old.reason;
      }
      records.set(key, entry);
    }
  }
  const recent = [...records.values()].sort((a, b) => b.at - a.at);
  // A busy allow-list feed should not push all correctable thumbnails out of the journal.
  const retained = new Set(recent.filter(r => r.type === 'visual').slice(0, 50));
  for (const record of recent) {
    if (retained.size >= REVIEW_LIMIT) break;
    retained.add(record);
  }
  return recent.filter(record => retained.has(record));
}

function recordHiddenReview(items) {
  return withReviewWrite(async () => {
    const { mytubeHiddenReview = [] } = await chrome.storage.local.get('mytubeHiddenReview');
    const next = mergeHiddenReview(mytubeHiddenReview, items, Date.now());
    if (JSON.stringify(next) !== JSON.stringify(mytubeHiddenReview)) {
      await chrome.storage.local.set({ mytubeHiddenReview: next, mytubeHasHiddenReview: !!next.length });
    }
    return { ok: true };
  });
}

// Old impression events have titles and feed scores. Only a saved visual hit
// identifies a visual rule. Older hits never contained a model explanation.
async function oldHiddenReview(hits, history, now) {
  const dataset = await db();
  const visual = new Map();
  for (const hit of hits?.hits || []) {
    const at = hit.at || (Number(hit.until) - 3600000);
    if (!Number.isSafeInteger(at) || at < now - REVIEW_AGE) continue;
    const h = history.find(row => row.id === hit.id);
    const row = { ...hit, type:'visual', rule:hit.match, profile:hits.profile, at,
      title:hit.title || h?.title, channel:hit.channel || h?.author };
    if (!visual.has(hit.id)) visual.set(hit.id, []);
    visual.get(hit.id).push(row);
  }
  const feed = new Map();
  await new Promise((resolve, reject) => {
    const cursor = dataset.transaction('events').objectStore('events').index('type').openCursor('impression', 'prev');
    let scanned = 0;
    cursor.onerror = () => reject(cursor.error);
    cursor.onsuccess = () => {
      const record = cursor.result;
      if (!record || scanned++ >= 3000) { resolve(); return; }
      const e = record.value;
      if (e.ts >= now - REVIEW_AGE) {
        for (const hit of visual.get(e.videoId) || []) { hit.title ||= e.title; hit.channel ||= e.channelName; }
        if (e.state === 'hide' && !visual.has(e.videoId) && !feed.has(e.videoId) && feed.size < REVIEW_LIMIT) {
          const reasons = Array.isArray(e.why) ? e.why.filter(s => typeof s === 'string').join(' · ') : '';
          feed.set(e.videoId, { id:e.videoId, type:'feed', reason:reasons || 'Hidden in an earlier feed. No detailed reason was saved.',
            title:e.title, channel:e.channelName, thumbnail:e.thumb, at:e.ts });
        }
      }
      record.continue();
    };
  });
  return [...feed.values(), ...[...visual.values()].flat()];
}

function initHiddenReview() {
  if (reviewMigration) return reviewMigration;
  reviewMigration = withReviewWrite(async () => {
    const data = await chrome.storage.local.get(['mytubeReviewMigrated','mytubeHiddenReview','mytubeVisualHits','history']);
    const current = data.mytubeHiddenReview || [];
    const legacy = data.mytubeReviewMigrated ? [] : await oldHiddenReview(data.mytubeVisualHits, data.history || [], Date.now());
    const next = mergeHiddenReview(current, legacy, Date.now());
    await chrome.storage.local.set({ mytubeHiddenReview: next, mytubeHasHiddenReview: !!next.length, mytubeReviewMigrated:true });
    return { ok:true };
  }).finally(() => { reviewMigration = undefined; });
  return reviewMigration;
}

function correctHiddenThumbnail(msg, fromFeed = false) {
  return withHistoryWrite(async () => {
    const keys = ['history','mytubeHiddenReview'];
    if (fromFeed) keys.push('mytubeVisualHits');
    const { history = [], mytubeHiddenReview = [], mytubeVisualHits } = await chrome.storage.local.get(keys);
    const previous = mytubeVisualCorrection(history, msg.id, msg.rule);
    const candidates = mytubeHiddenReview.filter(r => r.type === 'visual' && r.id === msg.id && r.rule === msg.rule &&
      r.thumbnail === msg.thumbnail && r.profile === msg.profile);
    let row = candidates.find(r => (r.sampleKey || '') === (msg.sampleKey || ''));
    if (fromFeed && msg.mode === 'similar') {
      const settings = await mytubeLoad();
      if (!settings.enabled || !settings.recs.enabled || !settings.recs.ai.visualEnabled || settings.recs.ai.profile !== msg.profile) {
        throw new Error('Thumbnail settings changed. Review the card again.');
      }
      // The user can reveal a fresh hit before its journal write finishes. Use
      // the worker's own result and reject a card whose artwork has since changed.
      const hits = mytubeVisualHits;
      if (hits?.profile === msg.profile && hits.scope === JSON.stringify(mytubeVisualRules(history))) {
        const hit = hits.hits.find(h => h.id === msg.id && h.thumbnail === msg.thumbnail && h.until > Date.now());
        if (hit) {
          if (hit.match !== msg.rule || (hit.sampleKey || '') !== (msg.sampleKey || '')) {
            throw new Error('The thumbnail changed. Review its latest image.');
          }
          row = { ...hit, rule:hit.match };
        }
      }
    }
    // An explicit exception outlives the recent-decisions list. Keep it
    // editable using the stored example even after its journal row expires.
    if (!row && previous && previous.mode !== 'clear' && msg.thumbnail === previous.thumbnail &&
      (msg.sampleKey || '') === (previous.sampleKey || '')) {
      row = { id:msg.id, rule:previous.rule, thumbnail:previous.thumbnail, sampleKey:previous.sampleKey };
    }
    if (!row && candidates.length) throw new Error('The thumbnail changed. Review its latest image.');
    if (!row || !['video','similar','undo'].includes(msg.mode)) throw new Error('This review is no longer available.');
    if ((previous?.at || 0) !== (msg.expectedAt || 0)) throw new Error('This choice changed. Review the latest decision.');
    if (msg.mode !== 'undo' && !mytubeVisualRules(history).some(r => r.text === row.rule)) {
      throw new Error('This thumbnail rule is no longer active.');
    }
    const at = Math.max(Date.now(), (previous?.at || 0) + 1);
    const undo = msg.mode === 'undo';
    const old = undo ? previous?.before : null;
    const mode = undo ? old?.mode || 'clear' : msg.mode;
    const correction = { rule:row.rule, mode, at };
    if (!undo && previous && previous.mode !== 'clear') {
      // Preserve a single undo step across reloads and across devices.
      const { before: unused, ...restore } = previous;
      correction.before = restore;
    }
    if (mode !== 'clear') {
      correction.thumbnail = mytubeThumbnailKey(undo ? old.thumbnail : row.thumbnail, row.id);
      correction.note = mode === 'similar' ? mytubeFeedbackText(undo ? old.note : msg.note) : '';
      const sample = undo ? old.sampleKey : row.sampleKey;
      if (/^[a-f0-9]{64}$/.test(sample || '')) correction.sampleKey = sample;
    }
    let entry = history.find(h => h.id === row.id);
    if (!entry) { entry = { id:row.id, title:row.title, author:row.channel, watched:0, duration:0, at }; history.push(entry); }
    entry.visualCorrections = [...(entry.visualCorrections || []).filter(c => c.rule !== row.rule), correction];
    await chrome.storage.local.set({ history: mytubeTrimHistory(history) });
    return { ok:true, at, previous:previous || null };
  });
}
