# MyTube

Personal YouTube extension for Vivaldi (any Chromium): hides the noise down to commenter avatars, picks video quality by rules, scores feed cards by your rules and watch history, and skips SponsorBlock segments.

## Install

1. Download the MyTube ZIP from [the latest release](https://github.com/DeKogen/MyTube/releases/latest) and extract the `MyTube` folder to a permanent location. A Git clone also works.
2. Open `vivaldi://extensions` and enable **Developer mode**.
3. Choose **Load unpacked** and select the folder containing `manifest.json`.
4. Refresh open YouTube tabs.

To update a ZIP installation, extract the new release over the same folder, click **Reload** on the extension card, then refresh YouTube. Keeping the same folder preserves the unpacked extension ID and its local settings. Git installations support **Check for updates**.

**Grayscale** is on by default for the YouTube interface, thumbnails and video playback, including fullscreen. Switch it off in the MyTube popup or under **Options → General** to restore color. MyTube registers your choice with the browser so new videos open in the selected mode even after clearing YouTube site data.

## Sync between machines

For Git updates, clone the repo over HTTPS and load it unpacked. To enable the native helper for ChatGPT on either type of installation, run this once from the extension folder on Windows:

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

On enabled feeds such as Home, Subscriptions and Search, MyTube scores each card using its channel boost and matching rules. Below the dim threshold the card is greyed, below the hide threshold it is hidden. The score tooltip lists the rules that fired. Feed controls and automatic assessments are disabled during playback and in fullscreen. Watch-page tags and the manual assessment under the player remain available.

Signals:

- **From the card**: title, channel, duration, views, age, watched progress, live/upcoming/Shorts, caps ratio, `!` and emoji counts.
- **From history** (local only, `chrome.storage.local`): `player.js` counts seconds actually played, seeking excluded. Per channel: `channelWatched`, `channelCompletion`, `channelAffinity` (0–100). Keywords from titles of videos watched ≥ 50 % give `keywordHits`. Entries older than three months weigh half.
- **From you**: More / Less / Hide in the popup on a watch page adjusts the channel boost (±20 or −1000). Channels are editable in options.

Text keys support `contains`, `!contains` and `~` (regex).

### Discovery

**Video frame thumbnails** is enabled by default under **Options → Home and feeds**. On Home, MyTube picks a detailed frame near the most replayed moment, or near the middle if the replay graph is missing. Hover over a timeline frame to see its time. When the timeline is too small for your card and display, MyTube looks for a higher-resolution automatic video still. A new card can briefly show a static placeholder. If a suitable frame is slow or unavailable, the original cover appears and stays steady while you look at it. MyTube keeps recent frames on this device for the next visit. Frame selection uses no playback or ChatGPT. If a saved visual rule is checking an image, **Show thumbnail** reveals it.

**Show whole rows on Home** is enabled by default under **Options → Home and feeds**. On a supported grid, MyTube adjusts the thumbnail size and column count to fit complete rows, including titles and controls. Small gaps can move a thin strip of the following row below the window. Tall cards and expanded details scroll naturally. Wheel, trackpad and keyboard keep the browser’s normal scrolling.

**Focused** is the default Home filter. It uses repeated negative feedback, interests and viewing patterns to make hiding decisions. **Fewer short excerpts and edits** filters identifiable excerpts up to two minutes long across topics, including movie scenes, podcast clips and gameplay highlights from unfamiliar channels. It also picks up labeled fan edits with few views. Set **⋯ → Format → Short excerpts** on a card to teach that preference across channels, or use **Want** to keep an individual exception. **Balanced** uses your regular scores and thresholds. Both modes are available directly in the toolbar popup.

Once positive-only discovery is active, Focused can introduce one neutral discovery, then measures the exploration allowance against the cards it actually shows. Use **Recommendations → Advanced** to change the allowance or the limit per channel. **Show hidden** reveals the reason on each card. For a thumbnail rule, choose **Allow similar** to teach an exception with the actual image, **Add context** to explain it or **Undo** to reverse it.

Signals added for this:

- **Interests / Avoid lists** in options → `interestHits`, `avoidHits`.
- **Bait words** list (editable, ru/en) → `baitHits`.
- **Regret learning**: a video opened and abandoned within 90 s marks its title words as "regret" terms → `regretHits`.
- `viewsPerDay` for "viral from a channel I never watched".
- Tag bar under the player after watching, grouped by sign. Good: would rewatch, learned something, interesting, well made, fun, calm. Neutral: background. Wrong: boring, too long / padded, outdated, nothing new, too many ads, low effort / AI, not my topic, bait, rage / drama. Each tag has a weight −3…3 and a "words" flag: topic tags (words on) teach the title-word profile, craft tags (words off) judge the channel only. Positive sum counts as finished, negative as abandoned, zero is only recorded. Keys: `tagScore`, `channelTagAvg`, `channelTagged`. The list is editable in options. It glows "How was it?" at 80 % or at the end.
- Open a thumbnail to signal curiosity. Repeated opens of different videos with similar titles give that topic a small boost. **Want** records an explicit preference.
- **Skip** hides the card and gives similar videos a small penalty. **Less like this** gives a stronger penalty. With history learning on, the filter also uses earlier skips and weighs repeated matches more heavily. **Undo** restores the previous choice and its effect on future scores. Use **⋯** for detailed feedback, including **Already watched** and **Later**.
- Under **⋯ → Format**, choose a format to see less often. For example, **Reactions** lowers the score of other identifiable reactions across channels. The optional AI note gives context for text-based viewing advice.
- Under **⋯ → Image**, describe a recurring visual detail, such as “an open mouth next to a giant red arrow.” Press Enter or choose **Save and hide**. MyTube checks the pictures of eligible nearby cards against your rule and available examples.
- Open **Review hidden** in the feed or from the MyTube popup to see recent decisions. **What matched** shows the concrete detail the model observed. **Allow this video** creates an exception for one video and rule. **Allow similar** also teaches that rule with the image MyTube evaluated. Use **Add context** to explain the distinction and **Undo** to reverse a correction. The local journal retains up to 150 recent decisions for 30 days. Saved exceptions remain available under **Allowed** after a decision leaves the journal. Earlier records can show the rule even when the original model did not give a reason.
- Turn on **Always hide matching formats** to remove identifiable examples of the selected formats from your feed. **Always hide titles containing** accepts a literal word or phrase, such as `celebrity gossip`. These explicit rules work with history learning off. **Undo** restores the previous choice. Use **Options → Recommendations → Preview rules → Allow again** to remove a visual rule, format block or title phrase.

History is not part of the settings export; it has its own download and clear buttons.

### ChatGPT viewing advice

On Windows, install the native helper using the command under **Sync between machines**. Open **Options → Recommendations → ChatGPT**, then **Sign in with ChatGPT**. Approve plan usage in the browser. Choose **Evaluate videos automatically** to start sending assessments to OpenAI. The feature starts off. The active account and this choice are local to each browser.

Use **Add account** to connect another ChatGPT account under a local name. After sign-in succeeds, MyTube uses that account for subsequent assessments. Use the **Active account** picker to switch back. Windows protects each registration separately. When OpenAI reports a limit, MyTube pauses that account and can retry after the reported delay, or after 15 minutes when the service gives no time. ChatGPT's usage page shows the account's plan and app limits. **Sign out** disconnects the selected profile. [OpenAI account management](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions)

The scenario and available minutes are optional. With learning enabled, MyTube adds channel affinity, feedback and a recent preference summary. From the last 30 days it draws up to three positive and three negative video examples, plus up to six distinct skip preferences with their optional notes. A recent matching skip can fill one of the three negative example slots. Plain skips are labeled as weak signals. The model also uses explicit ratings, typical viewing duration and local time in the context of the viewer's habits or stated plans. Turning off history learning excludes those history signals from the model input.

The assessment uses available subtitle excerpts, the author's description or the feed card. Expand the verdict on a card to see the reason in English and the evidence used. The verdict adjusts the card score by +40 for **watch**, −10 for **later** or −60 for **skip**. Explicit votes, ratings and blocks retain priority. Automatic requests run on enabled recommendation pages, up to four candidates per page and local hour, with a rolling cap of twelve automatic evaluations per hour across tabs. Other cards can be assessed on demand. The browser caches results for the same video and context during the session.

For a direct video link, use the assessment button under the player. If you open YouTube's transcript after receiving an assessment based on the description, you can ask MyTube to reassess using the visible transcript.

**Apply visual thumbnail rules** runs independently of automatic viewing advice. It uses the same account sign-in. Visual matching sends thumbnail pixels, rule descriptions and available reference images to the model. The extension keeps reference images and recent visual decisions in local browser storage. While it checks a picture, the title stays available. A slow or unavailable check offers **Show thumbnail** on that card. Switching this option off uncovers previews and keeps the rules for later.

## Sync between computers

Options → Sync. Connect with a GitHub token with the gist permission. The first machine creates the secret gist `mytube-sync.json`, and another machine with the same token can join it. The background merges every N minutes, after local changes and at browser start. Each video's latest feedback travels together with its reasons and expiry. Playback updates preserve that decision, including an undo. Channel boosts are merged by key. Other settings follow the latest save when settings sync is enabled. The GitHub token and the dataset stay in the browser.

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
