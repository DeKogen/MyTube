const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../src/whole-rows.js'), 'utf8');
const groupGaps = vm.runInNewContext(source + '\nmytubeGroupGaps', {Map});
const fit = vm.runInNewContext(source + '\nmytubeHomeGridFit');
const row = (id, top, bottom, extra = 0) => ({top, bottom, extra, cards:[id]});

test('a trailing strip becomes a stationary gap below the first complete rows', () => {
  const rows = [row('a', 60, 300), row('b', 320, 560), row('c', 580, 820)];
  assert.deepEqual([...groupGaps(rows, 600, 48)], [['c', 24]]);
  // The bounding box now includes the real gap. A later measurement must
  // reproduce the same margin, including after scrolling away and back.
  rows[2] = row('c', 580, 844, 24);
  assert.deepEqual([...groupGaps(rows, 600, 48)], [['c', 24]]);
  assert.deepEqual([...groupGaps(rows, 900, 48)], []);
});

test('only the next group gets extra space and oversized cards stay accessible', () => {
  const rows = [row('a', 60, 300), row('editor', 320, 1420), row('c', 1460, 1700)];
  assert.deepEqual([...groupGaps(rows, 600, 48)], []);
  const banner = [row('a', 990, 1230), row('b', 1250, 1490), row('c', 1510, 1750)];
  assert.deepEqual([...groupGaps(banner, 600, 48)], [['c', 12]]);
});

test('compact fitting uses readable 16:9 thumbnails and bounded Home gutters', () => {
  const W = 2448, margin = 16, meta = 85, gutter = 16, available = 1202;
  const result = fit(W, 4, margin, meta, gutter, available);
  assert.equal(result.columns, 4);
  const thumb = ((W - result.inset * 2) / result.columns - margin) * 9 / 16;
  const group = 3 * (thumb + meta) + 2 * gutter;
  assert.ok(group <= available && group > available - 2);
  assert.equal(fit(375, 1, 16, 85, 16, 750), null);
  assert.deepEqual([...groupGaps([row('a', 60, 300), row('b', 320, 560)], 460, 45)], []);
});
