// Keep recent Home frames across service worker and browser restarts. Store
// each display size separately so a phone-sized capture cannot fill a wide card.
const MYTUBE_FRAME_CACHE = (() => {
  const maxEntries = 96;
  const lifetime = 24 * 3600000;
  let connection;

  function database() {
    if (!connection) {
      connection = new Promise((resolve, reject) => {
        const open = indexedDB.open('mytube-replay-cache', 1);
        open.onupgradeneeded = () => {
          const frames = open.result.createObjectStore('frames', {keyPath:['id','tier']});
          frames.createIndex('key', 'frame.key');
          frames.createIndex('expiry', 'until');
        };
        open.onsuccess = () => {
          const db = open.result;
          db.onversionchange = () => { db.close(); connection = null; };
          resolve(db);
        };
        open.onerror = () => reject(open.error);
      }).catch(error => { connection = null; throw error; });
    }
    return connection;
  }

  async function read(id, tier, key) {
    try {
      const store = (await database()).transaction('frames').objectStore('frames');
      const entry = await request(key ? store.index('key').get(key) : store.get([id, tier]));
      return entry?.id === id && entry.until > Date.now() ? entry.frame : null;
    } catch { return null; }
  }

  async function save(id, tier, frame) {
    const tx = (await database()).transaction('frames', 'readwrite');
    const store = tx.objectStore('frames');
    const now = Date.now();
    return new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
      store.put({id, tier, frame, until:now + lifetime});
      const count = store.count();
      count.onsuccess = () => {
        let excess = count.result - maxEntries;
        const oldest = store.index('expiry').openKeyCursor();
        oldest.onsuccess = () => {
          const row = oldest.result;
          if (!row || (excess <= 0 && row.key > now)) return;
          store.delete(row.primaryKey);
          excess--;
          row.continue();
        };
      };
    });
  }

  async function get(id, width, cachedOnly) {
    const tier = MYTUBE_REPLAY_FRAME.tier(width);
    const saved = MYTUBE_REPLAY_FRAME.peek(id, width) || await read(id, tier);
    if (saved || cachedOnly) return saved;
    const frame = await MYTUBE_REPLAY_FRAME.get(id, width);
    if (frame) await save(id, tier, frame).catch(() => {});
    return frame;
  }

  async function exact(id, key) {
    if (!key || mytubeThumbnailKey(key, id) !== key || !key.startsWith('mytube-frame:')) return null;
    const saved = MYTUBE_REPLAY_FRAME.getByKey(id, key) || await read(id, 0, key);
    if (saved) return saved;
    // Older review entries predate separate display sizes and the disk cache.
    const legacy = await MYTUBE_REPLAY_FRAME.get(id);
    return legacy?.key === key ? legacy : null;
  }

  return {get, exact};
})();
