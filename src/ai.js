// Shared by the replay-frame and assessment workers. Watch pages and captions
// are read as bounded public responses without account cookies.
async function mytubeReadPublicText(url, maxBytes, partial = false) {
  const r = await fetch(url, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(6500) });
  if (!r.ok || !r.body) return '';
  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let size = 0, text = '';
  try {
    while (size < maxBytes) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      const part = value.subarray(0, maxBytes - size);
      text += decoder.decode(part, { stream: true });
      size += part.length;
    }
    return partial ? text + decoder.decode() : '';
  } finally { await reader.cancel().catch(() => {}); }
}

function mytubePageObject(html, marker) {
  const match = marker.exec(html);
  if (!match) return null;
  const start = marker.lastIndex;
  let depth = 0, quoted = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (quoted) {
      if (ch === '\\') i++;
      else if (ch === '"') quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      try { return JSON.parse(html.slice(start, i + 1)); } catch { return null; }
    }
  }
  return null;
}

// Service worker only. Fetch evidence on demand and send bounded, task-specific
// inputs through the registered MyTube host. OAuth stays outside the extension.
const MYTUBE_AI = (() => {
  const host = 'com.mytube.pull';
  const profileName = /^[a-z0-9][a-z0-9_-]{0,31}$/;
  const youtube = 'https://www.youtube.com';
  const tasks = new Map();
  let queue = Promise.resolve();
  let accountGeneration = 0;

  const error = (code, message) => ({ ok: false, code, error: message });
  const clean = (s, limit) => typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, limit) : '';
  const words = arr => Array.isArray(arr) ? arr.slice(0, 20).map(s => clean(s, 80)).filter(Boolean) : [];

  function native(message) {
    return new Promise(resolve => {
      const port = chrome.runtime.connectNative(host);
      const timer = setTimeout(() => finish(error('timeout', 'The local helper timed out.')),
        message.action === 'ai-login' ? 300000 : 120000);
      let done = false;
      function finish(result) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        port.disconnect();
        resolve(result);
      }
      port.onDisconnect.addListener(() => {
        // Read lastError even if the remote process already exited normally.
        void chrome.runtime.lastError;
        finish(error('unavailable', 'Could not reach the MyTube helper. Check its registration with tools/install.ps1.'));
      });
      port.onMessage.addListener(result => finish(result && typeof result.ok === 'boolean'
        ? result : error('unavailable', 'Update the local MyTube helper.')));
      port.postMessage(message);
    });
  }

  function excerpt(text) {
    const line = text.replace(/\s+/g, ' ').trim();
    if (line.length <= 4800) return line;
    // Sample the opening, middle and conclusion of long talks.
    const mid = Math.floor((line.length - 1500) / 2);
    return [line.slice(0, 1500), line.slice(mid, mid + 1500), line.slice(-1500)].join(' […] ');
  }

  async function evidence(id, visible) {
    let description = '', transcript = '', duration = null;
    if (visible?.transcript) return { ...visible, duration, source: 'captions' };
    try {
      const html = await mytubeReadPublicText(youtube + '/watch?v=' + id, 2500000, true);
      const player = mytubePageObject(html, /(?:\bytInitialPlayerResponse\s*=|window\["ytInitialPlayerResponse"\]\s*=)\s*(?=\{)/g);
      // YouTube can serve a watch page with a description even when its player
      // requires sign-in. Use only this video's own metadata from the page.
      if (player?.videoDetails?.videoId !== id || !player.videoDetails.shortDescription) {
        const page = mytubePageObject(html, /(?:\bytInitialData\s*=|window\["ytInitialData"\]\s*=)\s*(?=\{)/g);
        if (page?.currentVideoEndpoint?.watchEndpoint?.videoId === id) {
          const items = page.contents?.twoColumnWatchNextResults?.results?.results?.contents || [];
          const secondary = items.find(item => item.videoSecondaryInfoRenderer)?.videoSecondaryInfoRenderer;
          description = clean(secondary?.attributedDescription?.content || secondary?.description?.runs?.map(r => r.text).join(''), 1500);
        }
      }
      if (player?.videoDetails?.videoId === id) {
        description = clean(player.videoDetails.shortDescription, 1500) || description;
        duration = Number(player.videoDetails.lengthSeconds) || null;
        const tracks = player.captions?.playerCaptionsTracklistRenderer?.captionTracks;
        if (Array.isArray(tracks)) {
          const lang = (chrome.i18n.getUILanguage() || 'ru').split('-')[0];
          const preferred = tracks.filter(t => t?.languageCode?.split('-')[0] === lang);
          const track = preferred.find(t => t.kind !== 'asr') || preferred[0] || tracks.find(t => t && t.kind !== 'asr') || tracks[0];
          const url = new URL(track.baseUrl, youtube);
          if (url.origin === youtube && url.pathname === '/api/timedtext' && url.searchParams.get('v') === id) {
            url.searchParams.set('fmt', 'json3');
            const data = JSON.parse(await mytubeReadPublicText(url.href, 1500000));
            if (Array.isArray(data.events)) transcript = excerpt(data.events.map(e => (e.segs || []).map(s => s.utf8 || '').join('')).join(' '));
          }
        }
      }
    } catch { /* A public page or caption track can be unavailable. Use the best evidence available. */ }
    description = visible?.description || description;
    if (!description) {
      try {
        const d = await db();
        const saved = await request(d.transaction('videos').objectStore('videos').get(id));
        description = clean(saved?.description, 1500);
      } catch { /* The dataset is optional. */ }
    }
    return { description, transcript, duration, source: transcript ? 'captions' : description ? 'description' : 'card' };
  }

  async function context(settings, rawSignals, now, videoId) {
    const ai = settings.recs.ai;
    const signals = {};
    const learn = settings.recs.learn?.enabled === true;
    const fields = ['interestHits', 'avoidHits', 'baitHits', 'channelBoost', 'live', 'upcoming', 'short', 'ageDays', 'views'];
    if (learn) fields.push('channelAffinity', 'channelWatched', 'channelCompletion', 'channelTagAvg', 'channelTagged',
      'keywordHits', 'regretHits', 'skipSimilarityPenalty', 'tagScore', 'voteScore', 'watchedPct');
    for (const k of fields) {
      const value = rawSignals?.[k];
      if (typeof value === 'boolean' || Number.isFinite(value)) signals[k] = value;
    }
    const ctx = {
      date: [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-'),
      weekday: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][now.getDay()],
      localHour: now.getHours(), minutes: ai.minutes, scenario: clean(ai.scenario, 600),
      interests: words(settings.recs.interests), avoid: words(settings.recs.avoid), signals,
      reduceClips: settings.recs.filterMode === 'focused' && settings.recs.reduceClips === true,
    };
    if (learn) {
      const { history } = await chrome.storage.local.get('history');
      ctx.recentPreferences = mytubeRecentPreferences(history, settings.recs, now, videoId, rawSignals?.similarSkipId);
    }
    return ctx;
  }

  const enabled = s => !!(s.enabled && s.recs.enabled && s.recs.ai?.enabled);
  const disabled = () => error('disabled', 'Assessment is off or its settings have changed.');
  const offscreen = () => error('offscreen', 'This card is no longer on an active feed.');

  function cardProbe(sender, video, thumbnail) {
    return async () => {
      if (!Number.isInteger(sender.tab?.id)) return false;
      let timer;
      try {
        const target = sender.documentId ? { documentId: sender.documentId } : { frameId: 0 };
        const message = { type:'mytube-can-assess-card', id:video.id, thumbnail };
        // A suspended tab can neither confirm a card nor hold the shared queue.
        const result = await Promise.race([chrome.tabs.sendMessage(sender.tab.id, message, target),
          new Promise(resolve => { timer = setTimeout(resolve, 2000); })]);
        return result?.visible === true;
      } catch { return false; }
      finally { clearTimeout(timer); }
    };
  }

  function scheduleAssessment(key, run, source) {
    const existing = tasks.get(key);
    if (existing) {
      existing.sources.push(source);
      return existing.promise;
    }
    if (tasks.size >= 8) return { ...error('busy', 'The assessment queue is full.'), retryAt: Date.now() + 5000 };
    const sources = [source];
    const wanted = async () => {
      for (const check of sources) if (await check()) return true;
      return false;
    };
    const task = queue.then(async () => await wanted() ? run(wanted) : offscreen()).finally(() => tasks.delete(key));
    queue = task.catch(() => {});
    tasks.set(key, { promise:task, sources });
    return task;
  }

  async function modelRequest(message) {
    const r = await native(message);
    if (r.ok || !['rate', 'limit'].includes(r.code)) return r;
    const now = Date.now();
    const retryAt = Number.isSafeInteger(r.retryAt) && r.retryAt > now ? r.retryAt
      : now + (r.code === 'rate' ? 1 : 15) * 60000;
    const pause = { ...error(r.code, clean(r.error, 300) || 'ChatGPT is temporarily limited.'), retryAt };
    // Keep the pause on the account that made the request, even if the user
    // switched accounts before its response arrived.
    await chrome.storage.local.set({ ['mytubeAiPause:' + message.profile]: pause });
    return pause;
  }

  const vision = mytubeVisualAssessments(modelRequest, scheduleAssessment, () => accountGeneration);

  async function account(action, profile) {
    if (action === 'ai-profiles') {
      const result = await native({ action });
      if (!result.ok) return result;
      if (!Array.isArray(result.profiles)) return error('unavailable', 'Update the local MyTube helper.');
      return { ok: true, profiles: [...new Set(result.profiles.filter(p => typeof p === 'string' && profileName.test(p)))] };
    }
    if (typeof profile !== 'string' || !profileName.test(profile)) return error('profile', 'Invalid profile name.');
    const result = await native({ action, profile });
    // The host also clears local credentials when remote revocation is unconfirmed.
    if ((result.ok && action !== 'ai-status') || (action === 'ai-logout' && result.code === 'revocation')) {
      accountGeneration++;
      await chrome.storage.session.remove(['mytubeAiCache']);
      await chrome.storage.local.remove(['mytubeVisualVerdicts', 'mytubeVisualHits']);
    }
    return result;
  }

  async function assess(message, sender, page) {
    const raw = message.video;
    if (!raw || !/^[A-Za-z0-9_-]{11}$/.test(raw.id) || !clean(raw.title, 300)) return error('video', 'Could not read this video card.');
    const settings = await mytubeLoad();
    if (!enabled(settings)) return disabled();
    const profile = settings.recs.ai.profile;
    if (typeof profile !== 'string' || !profileName.test(profile)) return error('profile', 'Invalid profile name.');
    const video = { title: clean(raw.title, 300), channel: clean(raw.channel, 160),
      duration: Number.isFinite(raw.duration) && raw.duration > 0 ? Math.round(raw.duration) : null };
    if (!mytubeFeedRoute(page.pathname) && !(message.manual === true && page.pathname === '/watch' && page.searchParams.get('v') === raw.id)) return offscreen();
    const visible = message.manual === true && page.pathname === '/watch' && page.searchParams.get('v') === raw.id
      ? { description: clean(raw.description, 1500), transcript: clean(raw.transcript, 4800) } : null;
    const start = new Date();
    const scope = (s, time) => JSON.stringify([s.recs.ai, s.recs.learn?.enabled, words(s.recs.interests),
      words(s.recs.avoid), s.recs.filterMode, s.recs.reduceClips, time.toDateString(), time.getHours()]);
    const initialScope = scope(settings, start);
    const ctx = await context(settings, message.signals, start, raw.id);
    const signature = JSON.stringify(['en', profile, raw.id, video, ctx, visible]);
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(signature));
    const key = Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join('');
    const generation = accountGeneration;
    async function stillCurrent() {
      const s = await mytubeLoad();
      return generation === accountGeneration && enabled(s) && scope(s, new Date()) === initialScope;
    }
    return scheduleAssessment(key, async wanted => {
      if (!await stillCurrent()) return disabled();
      const state = await chrome.storage.session.get(['mytubeAiCache', 'mytubeAiBudget']);
      const now = Date.now();
      const cache = (state.mytubeAiCache || []).filter(e => e.until > now);
      const hit = cache.find(e => e.key === key);
      if (hit) return hit.result;
      const pause = await mytubeProfilePause(profile);
      if (pause) return pause;
      const autoTimes = (state.mytubeAiBudget || []).filter(t => t > now - 3600000);
      if (!message.manual && autoTimes.length >= 12) return { ...error('budget', 'Automatic assessments will resume later. You can still request one manually.'), retryAt: autoTimes[0] + 3600000 };

      const info = await evidence(raw.id, visible);
      if (!await stillCurrent()) return disabled();
      if (!await wanted()) return offscreen();
      if (!message.manual) await chrome.storage.session.set({ mytubeAiBudget: [...autoTimes, Date.now()] });
      const r = await modelRequest({ action: 'ai-assess', profile, input: {
        video: { ...video, duration: info.duration || video.duration, description: info.description, transcript: info.transcript },
        context: { ...ctx, source: info.source },
      } });
      if (!await stillCurrent()) return disabled();
      if (!r.ok) {
        if (r.code === 'limit' || r.code === 'rate') return r;
        return error(r.code || 'unavailable', clean(r.error, 300) || 'Could not assess this video.');
      }
      if (!['watch', 'later', 'skip'].includes(r.verdict) || !clean(r.reason, 500)) return error('response', 'Could not read the model explanation.');
      const result = { ok: true, source: info.source, verdict: r.verdict, reason: clean(r.reason, 500) };
      cache.push({ key, until: Date.now() + 3600000, result });
      await chrome.storage.session.set({ mytubeAiCache: cache.slice(-100) });
      return result;
    }, message.manual === true ? () => true : cardProbe(sender, raw));
  }

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (!msg || sender.id !== chrome.runtime.id) return false;
    let job;
    if (msg.type === 'mytube-ai-assess' || msg.type === 'mytube-visual-assess') {
      const page = mytubeSenderPage(sender);
      if (!page) return false;
      if (msg.type === 'mytube-ai-assess') job = assess(msg, sender, page);
      else job = mytubeFeedRoute(page.pathname)
        ? vision(msg.video, cardProbe(sender, msg.video, msg.video?.thumbnail)) : Promise.resolve(offscreen());
    } else if (['mytube-ai-profiles', 'mytube-ai-status', 'mytube-ai-login', 'mytube-ai-logout'].includes(msg.type)
      && sender.url?.split(/[?#]/)[0] === chrome.runtime.getURL('options/options.html')) {
      job = account(msg.type.slice('mytube-'.length), msg.profile);
    } else return false;
    job.then(reply, () => reply(error('unavailable', 'MyTube helper unavailable. Check the connection in settings.')));
    return true;
  });
  return { evidence };
})();
