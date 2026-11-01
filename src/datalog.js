// Event log for a future model: content scripts push events here, batches go to the
// background, which stores them in IndexedDB (extension origin). Export as JSONL from options.
// Schema: docs/DATASET.md.

const MYTUBE_LOG = (() => {
  let enabled = true;
  let queue = [];
  let timer = 0;

  function send(msg) {
    try {
      const p = chrome.runtime.sendMessage(msg);
      if (p && p.catch) p.catch(() => {});
    } catch (e) {
      /* extension reloaded */
    }
  }

  function flush() {
    if (!queue.length) return;
    const batch = queue;
    queue = [];
    send({ type: 'log', events: batch });
  }

  function event(type, data) {
    if (!enabled) return;
    queue.push({ ts: Date.now(), type, ...(data || {}) });
    if (queue.length >= 50) flush();
    else {
      clearTimeout(timer);
      timer = setTimeout(flush, 3000);
    }
  }

  function video(meta) {
    if (!enabled || !meta || !meta.id) return;
    send({ type: 'video', video: meta });
  }

  window.addEventListener('pagehide', flush);
  return { event, video, flush, setEnabled: (v) => { enabled = !!v; } };
})();
