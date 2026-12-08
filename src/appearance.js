// The registered document_start script supplies the saved mode before the first
// frame. Live settings can arrive in either order and always take precedence.
let mytubeAppearance;

function mytubePaintAppearance() {
  const root = document.documentElement;
  if (root && mytubeAppearance !== undefined) root.setAttribute('data-mytube-appearance', mytubeAppearance);
}

function mytubeSetAppearance(grayscale) {
  mytubeAppearance = grayscale ? 'gray' : 'color';
  mytubePaintAppearance();
}

function mytubePreloadAppearance(grayscale) {
  if (mytubeAppearance === undefined) mytubeSetAppearance(grayscale);
}

// At document_start the root can still be missing. Observe only its creation
// or replacement. Changes inside the page do not wake this observer.
new MutationObserver(mytubePaintAppearance).observe(document, { childList: true });

// Only an installation or update normally reaches this path. Read just the
// appearance then, independently of the rest of the content script's startup.
setTimeout(async () => {
  if (mytubeAppearance !== undefined) return;
  try {
    const { settings } = await chrome.storage.local.get('settings');
    mytubePreloadAppearance(mytubeWantsGrayscale(settings));
  } catch { /* The full settings load can still supply the mode. */ }
}, 0);
