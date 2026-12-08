// Chromium persists this script choice and can run it before the worker wakes.
// Always reread settings inside the queue so overlapping saves converge.
const APPEARANCE_SCRIPT_ID = 'mytube-appearance';
let registeredGrayscale;
let appearanceWrite;

function syncAppearanceRegistration(expected) {
  if (!appearanceWrite && typeof expected === 'boolean' && registeredGrayscale === expected) return Promise.resolve();
  const task = (appearanceWrite || Promise.resolve()).catch(() => {}).then(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    const grayscale = mytubeWantsGrayscale(settings);
    if (registeredGrayscale === grayscale) return;
    const js = [grayscale ? 'src/appearance-gray.js' : 'src/appearance-color.js'];
    const [existing] = await chrome.scripting.getRegisteredContentScripts({ ids: [APPEARANCE_SCRIPT_ID] });
    const matches = ['https://www.youtube.com/*'];
    const script = { id: APPEARANCE_SCRIPT_ID, js, matches, runAt: 'document_start',
      allFrames: false, world: 'ISOLATED', persistAcrossSessions: true };
    if (!existing) await chrome.scripting.registerContentScripts([script]);
    else if (existing.js?.length !== 1 || existing.js[0] !== js[0] || existing.runAt !== script.runAt ||
      existing.matches?.length !== 1 || existing.matches[0] !== matches[0] || existing.allFrames ||
      existing.persistAcrossSessions === false || (existing.world && existing.world !== script.world)) {
      await chrome.scripting.updateContentScripts([script]);
    }
    registeredGrayscale = grayscale;
  });
  appearanceWrite = task;
  const complete = () => { if (appearanceWrite === task) appearanceWrite = undefined; };
  task.then(complete, complete);
  return task;
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.settings) return;
  const next = mytubeWantsGrayscale(changes.settings.newValue);
  if (next === mytubeWantsGrayscale(changes.settings.oldValue)) return;
  syncAppearanceRegistration(next).catch(error => console.warn('Could not update the startup appearance.', error));
});
