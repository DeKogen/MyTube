// Service worker. A public watch page can contain both the replay graph and
// the contact sheets YouTube uses for timeline scrubbing.
const MYTUBE_REPLAY_FRAME = (() => {
  const cache = new Map(), pending = new Map();
  const maxBytes = 4 * 1024 * 1024;
  const widths = [320, 480, 640, 960, 1280];
  let active = 0;
  const waiting = [];

  function tier(physicalWidth) {
    if (!Number.isFinite(physicalWidth) || physicalWidth <= 0) return 0;
    return widths.find(width => width >= physicalWidth) || widths[widths.length - 1];
  }

  function peakTime(data, id, duration) {
    const current = data?.currentVideoEndpoint?.watchEndpoint?.videoId;
    if (current && current !== id) return null;
    const mutations = data?.frameworkUpdates?.entityBatchUpdate?.mutations;
    let bins, decorations;
    for (const update of Array.isArray(mutations) ? mutations : []) {
      const entity = update.payload?.macroMarkersListEntity;
      const list = entity?.markersList;
      if (list?.markerType !== 'MARKER_TYPE_HEATMAP' || (entity.externalVideoId && entity.externalVideoId !== id)) continue;
      bins = list.markers;
      decorations = list.markersDecoration?.timedMarkerDecorations;
      break;
    }
    // Older pages put the same bins in the player's overlay.
    if (!Array.isArray(bins) || !bins.length) {
      const bars = data?.playerOverlays?.playerOverlayRenderer?.decoratedPlayerBarRenderer
        ?.decoratedPlayerBarRenderer?.playerBar?.multiMarkersPlayerBarRenderer?.markersMap;
      const map = Array.isArray(bars) && bars.find(item => item.key === 'HEATSEEKER');
      bins = map?.value?.heatmap?.heatmapRenderer?.heatMarkers;
    }
    if (!Array.isArray(bins) || bins.length > 2000) return null;
    let best = null;
    for (const bin of bins) {
      const old = bin?.heatMarkerRenderer;
      const start = Number(old?.timeRangeStartMillis ?? bin?.startMillis);
      const width = Number(old?.markerDurationMillis ?? bin?.durationMillis);
      const score = Number(old?.heatMarkerIntensityScoreNormalized ?? bin?.intensityScoreNormalized);
      if (!Number.isFinite(start) || start < 0 || start >= duration || !Number.isFinite(width) || width <= 0 ||
          !(score > 0 && score <= 1) || (best && (best.score > score || (best.score === score && best.start <= start)))) continue;
      best = { start, end:Math.min(start + width, duration), score };
    }
    if (!best) return null;
    // The label may mark an exact time at either boundary of the winning bin.
    // Use the bin's centre if YouTube supplied only its normalized score.
    if (Array.isArray(decorations)) {
      for (const mark of decorations) {
        if (mark?.decorationTimeMillis == null) continue;
        const time = Number(mark?.decorationTimeMillis);
        if (time >= best.start && time <= best.end) return time;
      }
    }
    return (best.start + best.end) / 2;
  }

  function storyboardLevels(spec, id, duration, target, minWidth) {
    if (typeof spec !== 'string' || spec.length > 16000) return [];
    const [base, ...levels] = spec.split('|');
    const result = [];
    for (const [level, raw] of levels.slice(0, 8).entries()) {
      const fields = raw.split('#');
      const [width, height, count, cols, rows, interval] = fields.slice(0, 6).map(Number);
      if (fields.length !== 8 || ![width,height,count,cols,rows].every(n => Number.isSafeInteger(n) && n > 0) ||
          !Number.isSafeInteger(interval) || interval < 0 || width > 2560 || height > 2560 || count > 100000 ||
          width < minWidth || height < minWidth * 9 / 16 ||
          width * height * cols * rows > 16000000) continue;
      const [name, signature] = fields.slice(6);
      if (!/^[\w$-]+$/.test(name) || !/^[\w$.-]+$/.test(signature)) continue;
      const step = interval || duration / count;
      const last = Math.min(count - 1, Math.ceil(duration / step) - 1);
      const centre = Math.min(last, Math.round(target / step));
      // Use nearby storyboard samples rather than drifting through a long talk.
      const windowMs = Math.min(18000, Math.max(5000, duration * (target < 6000 ? 0.14 : 0.06)));
      // Some long videos have just one preview every 20–30 seconds. Include
      // the immediately adjacent previews even when their interval is wider.
      const outer = Math.max(1, Math.floor(windowMs / step));
      const offsets = [0];
      for (const n of [1, Math.max(1, Math.round(outer / 2)), outer]) offsets.push(n, -n);
      const indices = [...new Set(offsets.map(offset => centre + offset))].filter(i => i >= 0 && i <= last)
        .sort((a,b) => Math.abs(a * step - target) - Math.abs(b * step - target));
      const sheets = new Map();
      for (const index of indices) {
        const sheet = Math.floor(index / (cols * rows)), cell = index % (cols * rows);
        const path = base.replaceAll('$L', String(level)).replaceAll('$N', name).replaceAll('$M', String(sheet));
        let url;
        try { url = new URL(path, 'https://i.ytimg.com/'); } catch { continue; }
        if (url.origin !== 'https://i.ytimg.com' || url.username || url.password || url.hash ||
            !url.pathname.startsWith('/sb/' + id + '/') || !/\.jpg$/.test(url.pathname)) continue;
        url.search += (url.search ? '&' : '?') + 'sigh=' + signature;
        if (!sheets.has(url.href)) sheets.set(url.href, []);
        sheets.get(url.href).push({x:(cell % cols) * width, y:Math.floor(cell / cols) * height, width, height,
          timestamp:index * step / 1000});
      }
      if (sheets.size) result.push({width, sheets});
    }
    return result.sort((a,b) => b.width - a.width);
  }

  // At thumbnail size, a readable shot has edges in several parts of the
  // image. One line of credits, a small logo, flat colour and fades typically
  // do not. Use per-channel contrast so a dark but legible scene can win.
  function detailScore(ctx, bitmap, tile) {
    const w = 48, h = 32;
    ctx.drawImage(bitmap, tile.x, tile.y, tile.width, tile.height, 0, 0, w, h);
    const pixels = ctx.getImageData(0, 0, w, h).data;
    const colours = new Uint16Array(4096), cells = new Uint16Array(24);
    let dominant = 0, edges = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = (y * w + x) * 4;
        const colour = ((pixels[i] >> 4) << 8) | ((pixels[i+1] >> 4) << 4) | (pixels[i+2] >> 4);
        dominant = Math.max(dominant, ++colours[colour]);
        let contrast = 0;
        for (let channel = 0; channel < 3; channel++) {
          const p = i + channel;
          contrast = Math.max(contrast, Math.abs(pixels[p] - pixels[p-4]), Math.abs(pixels[p] - pixels[p-w*4]));
        }
        if (contrast >= 12) { cells[(y >> 3) * 6 + (x >> 3)]++; edges++; }
      }
    }
    const count = (w-2)*(h-2), background = dominant/count;
    let regions = 0;
    const bands = new Set(), columns = new Set();
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] < 4) continue;
      regions++;
      bands.add(Math.floor(i/6));
      columns.add(i%6);
    }
    if (background > 0.90 || regions < 5 || bands.size < 2 || columns.size < 2 || edges < count * 0.04) return 0;
    return Math.min(1, regions/16) * 0.5 + Math.min(0.75, 1-background) * 0.4 + Math.min(0.4, edges/count) * 0.5;
  }

  async function fetchBitmap(url) {
    const response = await fetch(url, {credentials:'omit', redirect:'error', referrerPolicy:'no-referrer',
      signal:AbortSignal.timeout(6500)});
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (!response.ok || !response.body || !['image/jpeg','image/webp'].includes(type) ||
        Number(response.headers.get('content-length')) > maxBytes) {
      await response.body?.cancel();
      return null;
    }
    const reader = response.body.getReader(), chunks = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) return null;
        chunks.push(value);
      }
    } finally { await reader.cancel().catch(() => {}); }
    const bitmap = await createImageBitmap(new Blob(chunks, { type }));
    if (bitmap.width * bitmap.height <= 16000000) return bitmap;
    bitmap.close();
    return null;
  }

  async function selectFrame(id, target, kind, levels, minWidth) {
    const sample = new OffscreenCanvas(48, 32).getContext('2d', {willReadFrequently:true});
    // Four storyboard requests total, with room for a neighbour on either
    // side of a sheet boundary and a lower resolution if a sheet is missing.
    let budget = 4;
    for (const {sheets} of levels.slice(0, 2)) {
      let best = null, used = 0;
      for (const [url, candidates] of sheets) {
        if (used >= 3 || budget <= 0) break;
        // Nearby tiles on this sheet were all scored. If the nearest one
        // was good, skip downloading another sheet for more distant frames.
        if (best && best.rank >= 0.8 && Math.abs(candidates[0].timestamp - target) >= best.distance) break;
        used++;
        budget--;
        let bitmap;
        try {
          bitmap = await fetchBitmap(url);
          if (!bitmap) continue;
          let selected = null;
          for (const tile of candidates) {
            if (tile.x + tile.width > bitmap.width || tile.y + tile.height > bitmap.height) continue;
            const score = detailScore(sample, bitmap, tile);
            if (!score) continue;
            const distance = Math.abs(tile.timestamp - target);
            const rank = score - Math.min(0.25, distance * 0.018);
            if (best && (rank < best.rank || (rank === best.rank && distance >= best.distance))) continue;
            best = {timestamp:tile.timestamp, distance, rank};
            selected = tile;
          }
          if (selected) best.canvas = copyTile(bitmap, selected, minWidth);
        } catch { /* Missing or undecodable sheet; try the remaining candidates. */ }
        finally { bitmap?.close(); }
      }
      if (best) return encode(id, best.canvas, kind, best.timestamp, target);
    }
    return null;
  }

  function copyTile(bitmap, {x,y,width,height}, requestedWidth) {
    const neededScale = requestedWidth ? Math.max(requestedWidth / width, requestedWidth * 9 / 16 / height) : 1;
    const scale = Math.min(1, neededScale, 1280 / Math.max(width, height));
    if (Math.round(width * scale) < requestedWidth || Math.round(height * scale) < requestedWidth * 9 / 16) return null;
    const canvas = new OffscreenCanvas(Math.round(width * scale), Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, x, y, width, height, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  async function encode(id, canvas, kind, timestamp, anchorTimestamp) {
    if (!canvas) return null;
    let jpeg = await canvas.convertToBlob({type:'image/jpeg', quality:0.87});
    if (jpeg.size > 200000) jpeg = await canvas.convertToBlob({type:'image/jpeg', quality:0.77});
    if (jpeg.type !== 'image/jpeg' || !jpeg.size || jpeg.size > 200000) return null;
    const bytes = new Uint8Array(await jpeg.arrayBuffer());
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hash = Array.from(digest, n => n.toString(16).padStart(2, '0')).join('');
    let text = '';
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return {image:'data:image/jpeg;base64,' + btoa(text), width:canvas.width, height:canvas.height,
      timestamp, anchorTimestamp, kind, key:'mytube-frame:' + id + ':' + hash};
  }

  // YouTube sometimes puts a widescreen still between two black bands in a
  // 4:3 JPEG. Retain the full image when either band contains picture detail.
  function stillBounds(bitmap, sample) {
    const {width, height} = bitmap;
    const bounds = {x:0, y:0, width, height};
    if (Math.abs(width / height - 4/3) > 0.015) return bounds;
    const h = Math.round(width * 9 / 16), inset = Math.floor((height - h) / 2);
    const w = 48, rows = 32;
    sample.drawImage(bitmap, 0, 0, width, height, 0, 0, w, rows);
    const data = sample.getImageData(0, 0, w, rows).data;
    const band = Math.max(1, Math.floor(inset * rows / height) - 1);
    for (const first of [0, rows - band]) {
      let light = 0;
      for (let i = first * w * 4; i < (first + band) * w * 4; i += 4) {
        if (Math.max(data[i], data[i + 1], data[i + 2]) > 18) light++;
      }
      if (light > w * band * 0.02) return bounds;
    }
    return {x:0, y:inset, width, height:h};
  }

  async function autoStill(id, name, minWidth) {
    const bitmap = await fetchBitmap('https://i.ytimg.com/vi/' + id + '/' + name + '.jpg');
    if (!bitmap) return null;
    try {
      const {width, height} = bitmap;
      // A missing numbered still can return a 120x90 placeholder.
      if (width < Math.max(320, minWidth) || height < Math.max(135, minWidth * 9 / 16) ||
          width > 2560 || height > 2560) return null;
      const ctx = new OffscreenCanvas(48,32).getContext('2d', {willReadFrequently:true});
      const tile = stillBounds(bitmap, ctx);
      if (!detailScore(ctx, bitmap, tile)) return null;
      return encode(id, copyTile(bitmap, tile, minWidth), 'still', null, null);
    } finally { bitmap.close(); }
  }

  async function load(id, minWidth) {
    const html = await mytubeReadPublicText('https://www.youtube.com/watch?v=' + id, 4 * 1024 * 1024, true);
    const player = mytubePageObject(html, /(?:\bytInitialPlayerResponse\s*=|window\["ytInitialPlayerResponse"\]\s*=)\s*(?=\{)/g);
    const details = player?.videoDetails;
    const duration = Number(details?.lengthSeconds) * 1000;
    const broadcast = player?.microformat?.playerMicroformatRenderer?.liveBroadcastDetails;
    if (details?.videoId !== id || (player.playabilityStatus?.status && player.playabilityStatus.status !== 'OK') ||
        details.isPrivate || details.isLive || details.isUpcoming || broadcast?.isLiveNow ||
        (details.isLiveContent && broadcast && !broadcast.endTimestamp)) return null;
    const spec = player.storyboards?.playerStoryboardSpecRenderer?.spec;
    if (spec && Number.isFinite(duration) && duration > 0) {
      const page = mytubePageObject(html, /(?:\bytInitialData\s*=|window\["ytInitialData"\]\s*=)\s*(?=\{)/g);
      const peak = peakTime(page, id, duration);
      const target = peak ?? duration / 2;
      const image = await selectFrame(id, target / 1000, peak === null ? 'middle' : 'peak',
        storyboardLevels(spec, id, duration, target, minWidth), minWidth);
      if (image) return image;
    }
    // Numbered stills are generated by YouTube. The public CDN does not
    // identify their capture time, so do not attribute them to the peak.
    const stills = minWidth ? [['mq2',320], ['hq2',480], ['sd2',640], ['maxres2',1280]]
      .filter(([,width]) => width >= minWidth).map(([name]) => name) : ['mq2','hq2'];
    for (const name of stills) {
      try {
        const image = await autoStill(id, name, minWidth);
        if (image) return image;
      } catch { /* Try the other standard still size. */ }
    }
    return null;
  }

  async function lookup(id, minWidth, cacheKey) {
    // Completing a lookup hands its slot directly to the oldest waiter.
    if (active < 3) active++;
    else await new Promise(resolve => waiting.push(resolve));
    try {
      const frame = await load(id, minWidth);
      // Negative results expire quickly for newly published videos.
      cache.set(cacheKey, {frame, until:Date.now() + (frame ? 6 * 3600000 : 10 * 60000)});
      if (cache.size > 96) cache.delete(cache.keys().next().value);
      return frame;
    } catch { return null; }
    finally {
      if (waiting.length) waiting.shift()();
      else active--;
    }
  }

  function get(id, physicalWidth) {
    if (typeof id !== 'string' || !/^[\w-]{11}$/.test(id)) return Promise.resolve(null);
    const minWidth = tier(physicalWidth);
    const cacheKey = id + ':' + minWidth;
    const saved = cache.get(cacheKey);
    if (saved?.until > Date.now()) return Promise.resolve(saved.frame);
    if (pending.has(cacheKey)) return pending.get(cacheKey);
    if (pending.size >= 24) return Promise.resolve(null);
    const task = lookup(id, minWidth, cacheKey).finally(() => pending.delete(cacheKey));
    pending.set(cacheKey, task);
    return task;
  }

  function getByKey(id, key) {
    if (!/^[\w-]{11}$/.test(id) || typeof key !== 'string' || !key.startsWith('mytube-frame:' + id + ':')) return null;
    for (const {frame, until} of cache.values()) {
      if (frame?.key === key && until > Date.now()) return frame;
    }
    return null;
  }

  function peek(id, physicalWidth) {
    const saved = cache.get(id + ':' + tier(physicalWidth));
    return saved?.until > Date.now() ? saved.frame : null;
  }

  return { get, getByKey, tier, peek };
})();
