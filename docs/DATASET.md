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
| `click` | `videoId`, `page`, `score`, `state`, `title`, `channelKey` | opening a video link on a card, including opening it in a new tab |
| `watch_start` | `videoId`, `title`, `channelName`, `channelKey`, `fromVideo`, `fromPage`, `hour` | player switched to a video |
| `watch_progress` | `videoId`, `watched` (s since last report), `position`, `rate` | every 30 s while playing |
| `watch_end` | `videoId`, `watched` (total s), `duration`, `completion` (%), `maxPos`, `seeksFwd`, `seeksBack`, `ended`, `rate`, `wallSec` | video changed or player gone |
| `reaction` | `videoId`, `action` (like, unlike, dislike, undislike) | like / dislike button |
| `subscribe` | `videoId`, `channelKey`, `channelName`, `action` | subscribe button |
| `vote` | `videoId`, `vote`, `why[]`, `feedbackAt`, optional `snoozeUntil` (Unix milliseconds), `title`, `channelKey`, `channelName`, `page` | committed decisions: want, seen, later (24 h), repeat (7 days), hide (Skip), meh (Less like this or detailed feedback), love or channel (channel controls), none (cleared). Undo can also restore the previous choice. Older versions used meh with reasons seen/notnow/repeat. |
| `tags` | `videoId`, `tags[]` (ids from the user's tag list), `tagScore` (sum of weights), `title`, `channelKey`, `channelName`, `watched`, `duration` | tag bar under the player, after watching; the full current tag set per video |
| `feedback` | `channelKey`, `channelName`, `delta`, `videoId`, `source` | channel boost change (popup, "more" / "block" votes and their undo) |
| `reveal` | `page`, `hidden`, `on` | "N hidden · show" chip |
| `sb_skip` / `sb_undo` | `videoId`, `category`, `start`, `end`, `uuid` | SponsorBlock |

Notes:

- `watched` counts seconds actually played; seeking does not add time. `completion` = min(watched, duration) / duration.
- A watch with `completion < 15`, `watched < 90` and `duration ≥ 180` is what the recommendation engine treats as "regret".
- Opening a card expresses curiosity. A plain Skip gives similar cards a small penalty. **Less like this** stores `vote: "meh"` and the reason `feedback:less-similar` for a stronger signal. Seen, Later and Seen too often keep their per-video effects. An undo restores the previous feedback.
- In a `meh` vote, `why[]` can include `format:<id>` or `presentation:<id>`. A paired `strict:format:<id>` explicitly hides that format. A `hide-title:<phrase>` rule matches whole words in a title. An optional `note:<text>` stores the viewer’s explanation (up to 160 characters). A skip can have several reasons.
- An explicit `visual:<description>` reason asks the image model to match future thumbnails. The history entry can carry the displayed YouTube CDN URL in `visualThumbnail`. The reference travels with its feedback decision during history sync. Image bytes stay outside the dataset export and sync payload.
- Impressions include the engine's `score` and `why`, so labels and features of the current heuristic are both available.
- Impression events record thumbnail URLs. The separate visual filter caches its reference images in local extension storage.
- The local hidden-video review retains the matched rule and the model’s observation separately. Recent matched images are cached locally. An explicit correction is stored under that video’s `visualCorrections` with the rule, mode, timestamp, optional note and reference. The history sync carries correction metadata and keeps the image bytes local.
- The log keeps the last 200 000 events; older ones are trimmed.
