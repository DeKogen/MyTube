# Dataset

Every interaction is logged locally (IndexedDB of the extension, `mytube-data`) so a model can be trained on it later. Export from options → Dataset as JSON Lines: one object per line, `kind` is `video` or `event`.

## video

Latest known metadata per video, keyed by `id`. Written when a watch starts.

| field | source |
|---|---|
| `id`, `title`, `channelId`, `channelName`, `channelKey` | player response / owner link |
| `duration` (s), `viewCount`, `publishDate`, `category`, `isLive`, `familySafe` | player response |
| `keywords` (≤ 50), `description` (≤ 2000 chars) | player response |
| `updatedAt` | ms epoch |

## event

Common fields: `ts` (ms epoch), `type`. Then by type:

| type | fields | when |
|---|---|---|
| `navigate` | `page` (home, subs, search, watch, channel, other), `path`, `query`, `videoId`, `channel` | every SPA navigation |
| `impression` | `videoId`, `page`, `pos`, `title`, `channelKey`, `channelName`, `duration`, `views`, `ageDays`, `watchedPct`, `live`, `upcoming`, `short`, `score`, `why[]`, `state` (shown, dim, hide), `thumb` | first time a card is scored on a page visit |
| `click` | `videoId`, `page`, `score`, `state`, `title`, `channelKey` | click on a card link |
| `watch_start` | `videoId`, `title`, `channelName`, `channelKey`, `fromVideo`, `fromPage`, `hour` | player switched to a video |
| `watch_progress` | `videoId`, `watched` (s since last report), `position`, `rate` | every 30 s while playing |
| `watch_end` | `videoId`, `watched` (total s), `duration`, `completion` (%), `maxPos`, `seeksFwd`, `seeksBack`, `ended`, `rate`, `wallSec` | video changed or player gone |
| `reaction` | `videoId`, `action` (like, unlike, dislike, undislike) | like / dislike button |
| `subscribe` | `videoId`, `channelKey`, `channelName`, `action` | subscribe button |
| `vote` | `videoId`, `vote` (want, meh, love, channel, none = undone), `why[]` (reason ids from the card tags list; `bait` was a separate vote before v0.13), `title`, `channelKey`, `channelName`, `page` | vote bar under a thumbnail; logged again on every reason toggle |
| `tags` | `videoId`, `tags[]` (ids from the user's tag list), `tagScore` (sum of weights), `title`, `channelKey`, `channelName`, `watched`, `duration` | tag bar under the player, after watching; the full current tag set per video |
| `feedback` | `channelKey`, `channelName`, `delta`, `videoId`, `source` | channel boost change (popup, "more" / "block" votes and their undo) |
| `reveal` | `page`, `hidden`, `on` | "N hidden · show" chip |
| `sb_skip` / `sb_undo` | `videoId`, `category`, `start`, `end`, `uuid` | SponsorBlock |

Notes:

- `watched` counts seconds actually played; seeking does not add time. `completion` = min(watched, duration) / duration.
- A watch with `completion < 15`, `watched < 90` and `duration ≥ 180` is what the recommendation engine treats as "regret".
- `vote` is the expectation before the click, `verdict` the judgement after watching; both exist for the same video when the user did both.
- Impressions include the engine's `score` and `why`, so labels and features of the current heuristic are both available.
- Thumbnails are URLs, not pixels; fetch them later if a vision model needs them.
- The log keeps the last 200 000 events; older ones are trimmed.
