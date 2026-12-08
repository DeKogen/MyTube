// Service worker only. Capture the displayed thumbnail variant and send pixels
// and explicit visual rules to the selected profile. A failed read has no verdict.
function mytubeVisualAssessments(native, scheduleAssessment, accountGeneration) {
  const referenceTasks = new Map();
  const hour = 3600000;
  const batchSize = 4;
  const exceptionBatchSize = 3;
  const samplePrefix = 'mytubeVisualSample:';
  let sampleQueue = Promise.resolve();
  const failure = (code, error, retryAt) => ({ ok: false, code, error, ...(retryAt ? { retryAt } : {}) });
  const disabled = () => failure('disabled', 'Visual filtering is off or the rules changed.');
  const enabled = s => s.enabled && s.recs.enabled && s.recs.ai?.visualEnabled;
  const referenceKey = url => 'mytubeVisualReference:' + url;

  async function digest(bytes) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return [...hash].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  async function readImage(url) {
    if (url.startsWith('mytube-frame:')) {
      const [, id, digest] = url.split(':');
      const frame = await MYTUBE_FRAME_CACHE.exact(id, url);
      if (frame?.key !== url) throw new Error('The displayed frame is unavailable.');
      return {image:frame.image, digest};
    }
    const response = await fetch(url, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(6500) });
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    const maxBytes = 4 * 1024 * 1024;
    if (!response.ok || !response.body || !['image/jpeg', 'image/webp'].includes(type) ||
        Number(response.headers.get('content-length')) > maxBytes) {
      await response.body?.cancel();
      throw new Error('Thumbnail unavailable.');
    }
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maxBytes) throw new Error('Thumbnail too large.');
        chunks.push(value);
      }
    } finally { await reader.cancel().catch(() => {}); }
    // Decoding and exporting the raster also removes unrelated image metadata.
    const bitmap = await createImageBitmap(new Blob(chunks, { type }));
    try {
      const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
      const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
      if (jpeg.type !== 'image/jpeg' || !jpeg.size || jpeg.size > 256 * 1024) throw new Error('Could not prepare thumbnail.');
      const bytes = new Uint8Array(await jpeg.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return { image: 'data:image/jpeg;base64,' + btoa(binary), digest: await digest(bytes) };
    } finally { bitmap.close(); }
  }

  async function configuration(videoId) {
    const [s, { history }] = await Promise.all([mytubeLoad(), chrome.storage.local.get('history')]);
    const rules = enabled(s) ? mytubeVisualRules(history) : [];
    const applicable = videoId ? rules.filter(rule => {
      const correction = mytubeVisualCorrection(history, videoId, rule.text);
      return !correction || correction.mode === 'clear';
    }) : rules;
    return { profile: s.recs.ai.profile, rules, applicable, scope: JSON.stringify(rules) };
  }

  function examplesOf(rules) {
    return rules.flatMap(rule => [rule, ...(rule.exceptions || [])]);
  }

  // Review records refer to the pixels the model saw. Keep a rolling window
  // for review and pin every sample an active correction uses for learning.
  function updateSamples(photo) {
    const task = sampleQueue.then(async () => {
      const { history, mytubeVisualSampleIndex = [] } = await chrome.storage.local.get(['history', 'mytubeVisualSampleIndex']);
      const pinned = new Set();
      for (const h of Array.isArray(history) ? history : []) {
        for (const correction of Array.isArray(h?.visualCorrections) ? h.visualCorrections : []) {
          if (correction?.mode === 'similar' && correction.sampleKey) pinned.add(correction.sampleKey);
        }
      }
      const keys = mytubeVisualSampleIndex.filter(key => key !== photo?.digest);
      if (photo) keys.push(photo.digest);
      const cut = keys.length - 150;
      const removed = keys.filter((key, index) => index < cut && !pinned.has(key));
      if (!photo && !removed.length) return;
      const obsolete = new Set(removed);
      const update = { mytubeVisualSampleIndex: keys.filter(key => !obsolete.has(key)) };
      if (photo) update[samplePrefix + photo.digest] = photo;
      await chrome.storage.local.set(update);
      if (removed.length) await chrome.storage.local.remove(removed.map(key => samplePrefix + key));
    });
    sampleQueue = task.catch(() => {});
    return task;
  }

  async function reference(rule) {
    if (rule.sampleKey) {
      const key = samplePrefix + rule.sampleKey;
      const sample = (await chrome.storage.local.get(key))[key];
      if (sample?.digest === rule.sampleKey && sample.image) return sample;
    }
    const url = mytubeThumbnailKey(rule.thumbnail, rule.videoId);
    if (!url) return null;
    if (!referenceTasks.has(url)) {
      const key = referenceKey(url);
      const task = (async () => {
        const stored = (await chrome.storage.local.get(key))[key];
        if (stored?.image && stored.digest) return stored;
        const photo = await readImage(url);
        if (examplesOf((await configuration()).rules).some(r => mytubeThumbnailKey(r.thumbnail, r.videoId) === url)) {
          await chrome.storage.local.set({ [key]: photo });
        }
        return photo;
      })().catch(() => null).finally(() => referenceTasks.delete(url));
      referenceTasks.set(url, task);
    }
    const photo = await referenceTasks.get(url);
    if (rule.sampleKey && photo?.digest !== rule.sampleKey) return null;
    if (rule.sampleKey && photo) await updateSamples(photo);
    return photo;
  }

  // Freeze the example when the user saves the rule. A publisher can replace
  // a thumbnail later at the very same URL.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(changes.history || changes.settings)) return;
    const history = changes.history;
    const oldRules = history ? mytubeVisualRules(history.oldValue) : [];
    const newRules = history ? mytubeVisualRules(history.newValue) : [];
    if (!changes.settings && JSON.stringify(oldRules) === JSON.stringify(newRules)) return;
    (async () => {
      const alive = new Set(examplesOf(newRules).map(r => mytubeThumbnailKey(r.thumbnail, r.videoId)).filter(Boolean));
      const removed = examplesOf(oldRules).map(r => mytubeThumbnailKey(r.thumbnail, r.videoId)).filter(url => url && !alive.has(url));
      if (removed.length) await chrome.storage.local.remove(removed.map(referenceKey));
      await updateSamples();
      const { rules } = await configuration();
      for (const example of examplesOf(rules)) await reference(example);
    })().catch(() => {});
  });

  // A normal batch can match any of its rules. A corrected rule is assessed
  // alone and must still match after every group of allowed examples.
  function* groups(rules) {
    let plain = [];
    for (const rule of rules) {
      if (rule.exceptions?.length) {
        if (plain.length) { yield plain; plain = []; }
        yield [rule];
      } else {
        plain.push(rule);
        if (plain.length === batchSize) { yield plain; plain = []; }
      }
    }
    if (plain.length) yield plain;
  }

  return async function assessVisual(video, source) {
    const url = mytubeThumbnailKey(video?.thumbnail, video?.id);
    if (!url || !/^[\w-]{11}$/.test(video?.id || '')) return failure('image', 'No supported thumbnail is available for this card.');
    const { profile, rules, applicable, scope } = await configuration(video.id);
    if (!rules.length) return disabled();
    const gen = accountGeneration();
    const candidateScope = JSON.stringify(applicable.map(rule => rule.text));
    const current = async () => {
      const config = await configuration(video.id);
      return gen === accountGeneration() && profile === config.profile && scope === config.scope &&
        candidateScope === JSON.stringify(config.applicable.map(rule => rule.text));
    };
    return scheduleAssessment(JSON.stringify(['visual', gen, profile, url, scope, candidateScope]), async wanted => {
      if (!await current()) return disabled();
      const { mytubeVisualVerdicts = [], mytubeVisualHits } = await chrome.storage.local.get(['mytubeVisualVerdicts', 'mytubeVisualHits']);
      const cache = mytubeVisualVerdicts.filter(item => item.until > Date.now());
      let candidate;
      try { if (applicable.length) candidate = await readImage(url); }
      catch { return failure('image', 'Could not read this thumbnail.', Date.now() + 2 * 60000); }
      async function classify(inputs, fingerprints) {
        const key = await digest(new TextEncoder().encode(JSON.stringify(['visual-v2', profile, candidate.digest, fingerprints])));
        const saved = cache.find(item => item.key === key);
        if (saved) return { ok: true, index: saved.index, reason: saved.reason };
        const pause = await mytubeProfilePause(profile);
        if (pause) return pause;
        if (!await current()) return disabled();
        if (!await wanted()) return failure('offscreen', 'This thumbnail is no longer on an active feed.');
        const result = await native({ action: 'ai-visual', profile, input: { image: candidate.image, rules: inputs } });
        if (!await current()) return disabled();
        if (!result?.ok) {
          return failure(result?.code || 'unavailable', result?.error || 'Could not assess this thumbnail.', result?.retryAt);
        }
        if (!Number.isInteger(result.index) || result.index < 0 || result.index > inputs.length ||
            typeof result.reason !== 'string' || result.reason.length > 240 || !!result.index !== !!result.reason.trim()) {
          return failure('response', 'Invalid thumbnail assessment.');
        }
        const reason = result.reason.replace(/\s+/gu, ' ').trim();
        cache.push({ key, index: result.index, reason, until: Date.now() + 7 * 24 * hour });
        // Keep completed batches even if a later batch is interrupted by a
        // quota limit or a worker restart.
        await chrome.storage.local.set({ mytubeVisualVerdicts: cache.slice(-512) });
        return { ok: true, index: result.index, reason };
      }
      let match = '', reason = '', missingExample = false;
      for (const batch of groups(applicable)) {
        const exceptions = batch[0].exceptions || [];
        if (exceptions.some(x => x.sampleKey === candidate.digest)) continue;
        const examples = await Promise.all(batch.map(reference));
        for (let start = 0; start < Math.max(1, exceptions.length); start += exceptionBatchSize) {
          const chunk = exceptions.slice(start, start + exceptionBatchSize);
          const photos = await Promise.all(chunk.map(reference));
          const inputs = batch.map((r, i) => ({ text: r.text, ...(examples[i] && { image: examples[i].image }) }));
          const fingerprints = batch.map((r, i) => [r.text, examples[i]?.digest || '']);
          if (chunk.length) {
            // Never hide a candidate under a rule if an allowed item could be
            // identical, or if its only distinguishing evidence is unavailable.
            if (chunk.some((x, i) => !photos[i] && !x.note)) missingExample = true;
            if (chunk.some((x, i) => photos[i]?.digest === candidate.digest || (!photos[i] && !x.note))) {
              match = ''; reason = ''; break;
            }
            inputs[0].allowed = chunk.map((x, i) => ({ note: x.note || '', ...(photos[i] && { image: photos[i].image }) }));
            fingerprints[0].push(chunk.map((x, i) => [x.note || '', photos[i]?.digest || '']));
          }
          const result = await classify(inputs, fingerprints);
          if (!result.ok) return result;
          match = result.index ? batch[result.index - 1].text : '';
          reason = result.reason;
          if (!match) break;
        }
        if (match) break;
      }
      if (!await current()) return disabled();
      if (!match && missingExample) return failure('image', 'An allowed example could not be loaded.', Date.now() + 2 * 60000);
      const previous = mytubeVisualHits?.profile === profile && mytubeVisualHits.scope === scope ? mytubeVisualHits.hits : [];
      const hits = previous.filter(h => h.until > Date.now() && !(h.id === video.id && h.thumbnail === url));
      const sampleKey = match ? candidate.digest : '';
      if (match) {
        await updateSamples(candidate);
        if (!await current()) return disabled();
        hits.push({ id: video.id, thumbnail: url, match, reason, sampleKey, until: Date.now() + hour,
          title: typeof video.title === 'string' ? video.title.slice(0, 300) : '',
          channel: typeof video.channel === 'string' ? video.channel.slice(0, 160) : '' });
      }
      await chrome.storage.local.set({ mytubeVisualHits: { profile, scope, hits: hits.slice(-300) } });
      return { ok: true, match, reason, sampleKey };
    }, source);
  };
}
