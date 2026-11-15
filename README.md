# MyTube

Personal YouTube extension for Vivaldi (any Chromium): hides the noise down to commenter avatars, picks video quality by rules, scores feed cards by your rules and watch history, and skips SponsorBlock segments.

## Install

1. Open `vivaldi://extensions`.
2. Enable Developer mode.
3. Load unpacked → the `MyTube` folder.
4. Reload open YouTube tabs.

After editing files: Reload on the extension card, then reload the YouTube tab.

## Sync between machines

On the other machine clone the repo over HTTPS, load it unpacked, then run once:

```
powershell -ExecutionPolicy Bypass -File tools\install.ps1
```

It registers a native messaging host (current user, no admin, no prompts). "Check for updates" in options asks the host to run `git pull` and reloads the extension when the manifest version changes, so bump `version` with every push. The options page shows the extension id; if it differs from the one the installer printed, rerun with `-ExtensionId <id>`. Open YouTube tabs need a refresh after a reload.

Optional: `-AutoPull` also registers a scheduled task that pulls at logon, on session unlock and once a day; the extension re-reads `manifest.json` every 15 minutes and reloads itself on a version change. `tools\uninstall.ps1` removes everything.

## Layout

| File | Purpose |
|---|---|
| `src/registry.js` | Toggle registry. One line per item. |
| `src/settings.js` | Defaults, merge, load/save. |
| `src/content.js` | Hides elements via CSS, runs behavioural toggles, element picker. |
| `src/recs.js` | Recommendation engine: parses cards, scores them, builds the history profile. |
| `src/player.js` | Page context: quality rules, player API, watch tracking, SponsorBlock. |
| `src/datalog.js` | Event log for a future model (batches events to the background). |
| `src/background.js` | Hotkey, speed probe, SponsorBlock requests, dataset store (IndexedDB). |
| `src/sync.js` | Gist sync: merge rules, GitHub calls, alarms (background only). |
| `options/` | Options page: toggles, custom elements, quality rules, recommendations, SponsorBlock, export/import. `preview.js` renders the TV preview: schematic YouTube pages that react to toggles, a quality rule simulator, scored sample cards, a SponsorBlock bar. |
| `popup/` | Toolbar popup: on/off, pick element, current quality, channel boost. |
| `icons/make-icons.py` | Icon generator (retro TV). `python icons/make-icons.py`, needs Pillow. |
| `tools/` | Native messaging host for updates and optional pull task for a second machine. |

## Add a toggle

In `src/registry.js`:

```js
{ id: 'c-timestamps', group: 'comments', def: false,
  label: 'Comment timestamps',
  css: '#comments #published-time-text' },
```

`def: true` = on by default. For behaviour beyond CSS add `action: 'name'` and handle it in `runActions()` in `content.js`. For a layout change instead of hiding put raw CSS in `style` (see "Center title, channel and comments"). Give the toggle a preview by adding an element with `data-t="<id>"` to the matching scene in `options/preview.js`.

## Hide anything without code

On a YouTube page press `Alt+Shift+M` (or the popup button), hover, click, pick a selector. It lands in Custom elements in options.

## Quality rules

Rules are checked top to bottom; the first one whose conditions all match wins. Target can be a level (`hd1080`), `fit` (lowest level not below the player's physical size), `max` or `auto`.

Condition keys: `playerHeight`, `playerWidth`, `windowHeight`, `windowWidth`, `screenHeight`, `screenWidth`, `dpr`, `fullscreen`, `theater`, `pip`, `downlink`, `effectiveType`, `saveData`, `speedMbps`, `hour`, `live`, `maxAvailable`.

`downlink` comes from the Network Information API: Chrome caps it at 10 Mbps and estimates it from recent tab activity, so a fresh page often reports 1–2 Mbps on a good connection. Defaults therefore use only `saveData` and `effectiveType`. For real numbers enable the speed probe: the background downloads a file every N minutes and computes Mbps. Default host is `speed.cloudflare.com`, already allowed in the manifest.

A manual pick in the player menu is respected until the video changes (configurable).

## Recommendations

Every card (home, subscriptions, search, related) gets a score: channel boost plus **all** matching rules. Below the dim threshold the card is greyed, below the hide threshold it is hidden. Optional: sort home/subscriptions by score, show the score on the card (hover shows which rules fired).

Signals:

- **From the card**: title, channel, duration, views, age, watched progress, live/upcoming/Shorts, caps ratio, `!` and emoji counts.
- **From history** (local only, `chrome.storage.local`): `player.js` counts seconds actually played, seeking excluded. Per channel: `channelWatched`, `channelCompletion`, `channelAffinity` (0–100). Keywords from titles of videos watched ≥ 50 % give `keywordHits`. Entries older than three months weigh half.
- **From you**: More / Less / Hide in the popup on a watch page adjusts the channel boost (±20 or −1000). Channels are editable in options.

Text keys support `contains`, `!contains` and `~` (regex).

### Discovery

Home is the discovery feed: it is no longer hidden or redirected by default. In allow-list mode (on for Home and the related column by default) a card is shown only when its score is positive, so it needs a reason: a channel you finish, a match with your interests list, a new channel on your topics. Everything else is hidden; a chip in the corner shows "N hidden · show" and reveals them dimmed.

So the feed does not collapse into one channel, allow-list pages have two variety limits (options → Discovery): at most **2 cards per channel** (a card you voted want ignores the cap), and up to **35 % of the feed** is filled with neutral cards (score ≤ 0, not dimmed) from channels not on screen yet, at most one per channel, outlined in blue dashes. Want / skip on them is how the feed learns new channels. The score tooltip shows `channel cap` or `explore: new channel`.

Signals added for this:

- **Interests / Avoid lists** in options → `interestHits`, `avoidHits`.
- **Bait words** list (editable, ru/en) → `baitHits`.
- **Regret learning**: a video opened and abandoned within 90 s marks its title words as "regret" terms → `regretHits`.
- `viewsPerDay` for "viral from a channel I never watched".
- Tag bar under the player after watching, grouped by sign. Good: would rewatch, learned something, interesting, well made, fun, calm. Neutral: background. Wrong: boring, too long / padded, outdated, nothing new, too many ads, low effort / AI, not my topic, bait, rage / drama. Each tag has a weight −3…3 and a "words" flag: topic tags (words on) teach the title-word profile, craft tags (words off) judge the channel only. Positive sum counts as finished, negative as abandoned, zero is only recorded. Keys: `tagScore`, `channelTagAvg`, `channelTagged`. The list is editable in options. It glows "How was it?" at 80 % or at the end.
- Vote bar under every thumbnail. This video: want / skip, stored per video (`vote` key, ±100 by default) and teaching the profile like a finished or abandoned watch. After a vote a "why?" row appears with reasons from an editable list (my topic, curious, trusted channel · not my topic, seen it, not now, too long, too short, outdated, same again, low effort / AI, bait, rage / drama). A reason has a weight (sums into `voteScore`, ids in `voteWhy`) and a "words" flag: topic reasons teach the title-word profile, the others only count for the channel. This channel: more (+20 boost) / block (−1000); undoing or switching a vote reverts the boost. On narrow cards only the icons are shown. Everything is logged to the dataset as a label.

History is not part of the settings export; it has its own download and clear buttons.

## Sync between computers

Options → Sync. Paste a GitHub token with the gist permission and press Connect: the first machine creates a secret gist `mytube-sync.json`, every other machine with the same token finds it. The background merges every N minutes, half a minute after each change and at browser start. History is merged per video (newer entry wins, votes and tags are never dropped by an entry without them, watched seconds are the max), channel boosts are a union, settings come from the machine that saved last when "also sync settings" is on. The token stays in the browser and is not exported. The dataset is not synced.

Debug in the YouTube tab console (MyTube extension context): `MYTUBE_RECS._.extract(document.querySelector('ytd-rich-item-renderer'))`.

## Dataset

Everything you do is logged locally for a future model: impressions with the engine's score, clicks, watch sessions (seconds played, seeks, completion, speed), full video metadata (description, keywords, category), likes, subscriptions, SponsorBlock skips, searches. Options → Dataset exports it as JSON Lines. Schema: [docs/DATASET.md](docs/DATASET.md).

## SponsorBlock

Segments come from the public [SponsorBlock](https://sponsor.ajay.app) database, queried by the first four hex chars of SHA-256(videoID), so the server cannot tell which video is open. The background fetches, caches for an hour. `player.js` skips, mutes or only marks each category on the progress bar. After a skip a "Skipped" toast offers undo; seeking back into a skipped segment also disables it until the video changes.

Read-only: no voting or submitting.

## Ads

Nothing is blocked on the network. `player.js` does what uBlock Origin's YouTube filters do: it strips the ad schedule (`adPlacements`, `adSlots`, `playerAds`, `adBreakHeartbeatParams`) and the feed ad items (`adSlotRenderer` and friends) from YouTube's own data before YouTube's code reads it. Entry points covered: inline `ytInitialPlayerResponse` / `ytInitialData` (property setters installed at `document_start`), `fetch` and XHR bodies for `/youtubei/v1/*`, and the clean `fetch` YouTube pulls from a freshly inserted iframe (the iframe gets ours, the inline script doing it is emptied, like uBO's `rmnt`).

YouTube runs a set of probes on every watch page and reports each result to the server, which then serves the "Ad blockers violate YouTube's Terms of Service" screen. The code is written around them, and these are the rules to keep:

- `JSON.parse` and `Response.prototype.json` stay untouched. YouTube parses fixtures that contain `adPlacements` through them and compares the result with the original object.
- A `Request` whose `url` getter was overridden on the instance (YouTube fakes `/youtubei/v1/player` over a `data:` URL) is read through the prototype getter, so the fixture is left alone.
- No synthetic click on the skip button (`isTrusted` is checked), no seeking or fast-forward inside an ad (progress faster than wall-clock is reported). An ad that still plays is only muted; server-stitched ads (`SSAP, AD` in stats for nerds) are skipped by seeking, as uBO does.
- Never hide `#player-ads`, and give every ad selector a real ancestor: YouTube appends probe elements to `<body>` (`#player-ads`, a bare `.ytd-ad-slot-renderer` chain) and reports a hidden one.
- Never remove `auxiliaryUi.messageRenderers` from a player response: the server signs its presence.
- The player event `onAbnormalityDetected` turns a detection into the enforcement screen; the callbacks that register its listeners are dropped from `Promise.prototype.then`, as uBO's quick-fixes do.
- Any network-level blocker on youtube.com must be off (Vivaldi's built-in blocker, DNS blockers): YouTube fetches an ad-tier stream URL and `googleads.g.doubleclick.net/pagead/id` on purpose and reports a failed one.

This is an arms race: when ads come back or the popup returns, compare with uBO's `filters/quick-fixes.txt` in uAssets and re-read the probe list in YouTube's `desktop_polymer` bundle (search for `biscottiBasedDetection`).

## When YouTube changes markup

Selectors in `registry.js` follow the current YouTube DOM. When something stops hiding, grab a new selector with the picker and replace the old one.
