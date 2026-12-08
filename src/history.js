// The service worker owns writes to history. A click opening a new tab and
// playback in that tab can arrive at the same time as feedback on the feed.
let historyQueue = Promise.resolve();
function withHistoryWrite(operation) {
  const result = historyQueue.then(operation);
  historyQueue = result.catch(() => {});
  return result;
}

// Multiple cards may carry the same rule. Release all copies in one write so
// an older decision on another card cannot keep the rule active.
function removePreviewRule(rule) {
  return withHistoryWrite(async () => {
    const format = MYTUBE_SKIP_FORMATS.some(item => item.id === rule);
    const title = typeof rule === 'string' && rule.startsWith('hide-title:') && rule === mytubeHiddenTitle(rule.slice(11));
    const visual = typeof rule === 'string' && rule.startsWith('visual:') && rule === mytubeVisualRule(rule.slice(7));
    if (!format && !title && !visual) throw new Error('Unknown preview rule.');
    const marker = format ? 'strict:' + rule : rule;
    const { history } = await chrome.storage.local.get('history');
    const entries = Array.isArray(history) ? history : [];
    let changed = false;
    const now = Date.now();
    for (const entry of entries) {
      const exception = visual && entry?.visualCorrections?.find(c => c.rule === rule.slice(7) && c.mode !== 'clear');
      if (exception) {
        entry.visualCorrections = entry.visualCorrections.map(c => c === exception ?
          { rule: c.rule, mode: 'clear', at: Math.max(now, c.at + 1) } : c);
        changed = true;
      }
      if (entry?.vote !== 'meh' || !Array.isArray(entry.why) || !entry.why.includes(marker)) continue;
      entry.why = entry.why.filter(id => id !== marker);
      if (visual && !entry.why.some(id => typeof id === 'string' && id.startsWith('visual:'))) delete entry.visualThumbnail;
      if (!entry.why.length) { entry.vote = 'hide'; delete entry.why; }
      entry.feedbackAt = Math.max(now, (Number(entry.feedbackAt) || 0) + 1);
      changed = true;
    }
    if (changed) await chrome.storage.local.set({ history: entries });
    return { ok: true };
  });
}

function recordHistoryChange(change) {
  return withHistoryWrite(async () => {
    if (!change || !/^[\w-]{11}$/.test(change.id) || !Number.isSafeInteger(change.at) || change.at <= 0) {
      throw new Error('Invalid video details.');
    }
    const data = await chrome.storage.local.get(change.kind === 'feedback' ? ['history', 'settings'] : 'history');
    const entries = Array.isArray(data.history) ? data.history : [];
    let entry = entries.find(h => h.id === change.id);
    if (!entry) {
      entry = { id: change.id, title: '', author: '', key: '', watched: 0, duration: 0, at: 0 };
      entries.push(entry);
    }
    // Freeze the timestamp of a legacy vote before playback can move its expiry.
    if (entry.vote && !entry.feedbackAt) entry.feedbackAt = entry.at;
    const at = change.at;
    let boostDelta = 0;
    const voteBoost = vote => vote === 'love' ? 20 : vote === 'channel' ? -1000 : 0;
    switch (change.kind) {
      case 'feedback':
        if (change.expectedFeedbackAt !== undefined && change.expectedFeedbackAt !== entry.feedbackAt) {
          throw new Error('This choice changed in another tab.');
        }
        if (entry.feedbackAt > at) throw new Error('This video has newer feedback.');
        boostDelta = voteBoost(change.vote) - voteBoost(entry.vote);
        entry.feedbackAt = at;
        for (const k of ['vote', 'why', 'snoozeUntil', 'visualThumbnail']) delete entry[k];
        if (change.vote) {
          if (!['seen', 'later', 'repeat', 'hide', 'want', 'love', 'meh', 'bait', 'channel'].includes(change.vote)) {
            throw new Error('Unknown feedback choice.');
          }
          entry.vote = change.vote;
          if (Array.isArray(change.why) && change.why.length) {
            entry.why = [...new Set(change.why.filter(x => typeof x === 'string')
              .map(id => id.startsWith('visual:') ? mytubeVisualRule(id.slice(7)) : id).filter(Boolean))];
            if (change.vote === 'meh' && entry.why.some(id => id.startsWith('visual:'))) {
              const url = mytubeThumbnailKey(change.visualThumbnail, change.id);
              if (url) entry.visualThumbnail = url;
            }
          }
          if (['later', 'repeat'].includes(change.vote) && Number.isSafeInteger(change.snoozeUntil)) {
            entry.snoozeUntil = change.snoozeUntil;
          }
        }
        break;
      case 'open':
        entry.openedAt = Math.max(at, entry.openedAt || 0);
        break;
      case 'watch':
        if (!Number.isFinite(change.seconds) || change.seconds <= 0) throw new Error('Invalid watch time.');
        entry.watched = Math.round((Number(entry.watched) || 0) + change.seconds);
        break;
      case 'tag': {
        if (typeof change.tag !== 'string' || typeof change.selected !== 'boolean') throw new Error('Invalid tag.');
        const tags = new Set(mytubeWatchTags(entry));
        if (change.selected) tags.add(change.tag); else tags.delete(change.tag);
        entry.tags = [...tags];
        entry.tagsAt = Math.max(at, entry.tagsAt || 0);
        delete entry.verdict;
        break;
      }
      default: throw new Error('Unknown history change.');
    }
    for (const key of ['title', 'author', 'key']) {
      if (typeof change[key] === 'string' && change[key] && (!entry[key] || change.kind === 'watch')) {
        entry[key] = change[key].slice(0, 500);
      }
    }
    if (Number.isFinite(change.duration) && change.duration > 0) entry.duration = Math.round(change.duration);
    entry.at = Math.max(entry.at || 0, at);
    const update = { history: mytubeTrimHistory(entries) };
    const channelKey = entry.key || (entry.author ? 'name:' + entry.author.trim().toLowerCase() : '');
    if (boostDelta && channelKey) {
      const settings = mytubeMerge(data.settings);
      const prev = settings.recs.channels[channelKey];
      settings.recs.channels[channelKey] = { name: entry.author || channelKey, boost: (Number(prev?.boost) || 0) + boostDelta };
      settings.savedAt = Date.now();
      update.settings = settings;
    }
    await chrome.storage.local.set(update);
    return { ok: true, boostDelta: channelKey ? boostDelta : 0, channelKey, channelName: entry.author };
  });
}
