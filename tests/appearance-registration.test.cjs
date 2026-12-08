const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function harness(initial = {}, registered) {
  const state = { settings:initial };
  const calls = [];
  let onChanged, beforeWrite;
  let script = registered;
  const chrome = {
    storage: {
      local: {
        async get() { return structuredClone(state); },
        async set({ settings }) {
          const oldValue = state.settings;
          state.settings = structuredClone(settings);
          onChanged({ settings:{ oldValue, newValue:state.settings } }, 'local');
        },
      },
      onChanged:{ addListener(fn) { onChanged = fn; } },
    },
    scripting: {
      async getRegisteredContentScripts() { calls.push('get'); return script ? [script] : []; },
      async registerContentScripts([value]) { calls.push('add'); script = structuredClone(value); },
      async updateContentScripts([value]) {
        calls.push('update');
        if (beforeWrite) await beforeWrite();
        script = structuredClone(value);
      },
    },
  };
  const box = vm.createContext({ chrome });
  for (const name of ['registry', 'settings', 'appearance-registration']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src', name + '.js'), 'utf8'), box);
  }
  return { box, chrome, calls, state, script:() => script, setBeforeWrite:fn => { beforeWrite = fn; } };
}

test('one persistent preload represents legacy defaults, color opt-out and the master switch', async () => {
  const h = harness();
  await h.box.syncAppearanceRegistration();
  const gray = h.script();
  assert.deepEqual(gray, { id:'mytube-appearance', js:['src/appearance-gray.js'], matches:['https://www.youtube.com/*'],
    runAt:'document_start', allFrames:false, world:'ISOLATED', persistAcrossSessions:true });
  await h.chrome.storage.local.set({settings:{enabled:true, toggles:{grayscale:true}, savedAt:100}});
  await h.box.syncAppearanceRegistration(true);
  assert.deepEqual(h.calls, ['get','add']);
  await h.chrome.storage.local.set({settings:{enabled:false}});
  await h.box.syncAppearanceRegistration(false);
  assert.deepEqual(h.script().js, ['src/appearance-color.js']);
  await h.chrome.storage.local.set({settings:{enabled:true, toggles:{grayscale:false}}});
  await h.box.syncAppearanceRegistration(false);
  assert.deepEqual(h.calls, ['get','add','get','update']);
  const restarted = harness(h.state.settings, h.script());
  await restarted.box.syncAppearanceRegistration();
  assert.deepEqual(restarted.calls, ['get']);
});

test('an acknowledged UI save waits for the newest effective appearance during overlapping changes', async () => {
  const h = harness();
  h.box.document = {};
  h.box.location = { protocol:'chrome-extension:' };
  h.chrome.runtime = { sendMessage:async msg => {
    assert.equal(msg.type, 'mytube-sync-appearance');
    await h.box.syncAppearanceRegistration(msg.grayscale);
    return {ok:true};
  } };
  await h.box.syncAppearanceRegistration();
  let started, release;
  const writing = new Promise(resolve => { started = resolve; });
  const blocked = new Promise(resolve => { release = resolve; });
  h.setBeforeWrite(() => { started(); return blocked; });
  let saved = false;
  const off = h.box.mytubeSave({ enabled:false }).then(() => { saved = true; });
  await writing;
  assert.equal(saved, false);
  const on = h.box.mytubeSave({ enabled:true, toggles:{ grayscale:true } });
  release();
  await Promise.all([off, on]);
  assert.deepEqual(h.script().js, ['src/appearance-gray.js']);
  assert.deepEqual(h.calls, ['get','add','get','update','get','update']);
});

test('rapid saves on the same settings object remain distinguishable to the options page', async () => {
  const h = harness();
  h.box.Date = { now:() => 100 };
  const settings = {enabled:true};
  await h.box.mytubeSave(settings);
  assert.equal(h.state.settings.savedAt, 100);
  await h.box.mytubeSave(settings);
  assert.equal(h.state.settings.savedAt, 101);
});
