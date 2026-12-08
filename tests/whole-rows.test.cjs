const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../src/whole-rows.js'), 'utf8');
const groupGaps = vm.runInNewContext(source + '\nmytubeGroupGaps', {Map});
const row = (id, top, bottom, extra = 0) => ({top, bottom, extra, cards:[id]});

test('a trailing strip becomes a stationary gap below the first complete rows', () => {
  const rows = [row('a', 60, 300), row('b', 320, 560), row('c', 580, 820)];
  assert.deepEqual([...groupGaps(rows, 600, 48)], [['c', 60]]);
  // The bounding box now includes the real gap. A later measurement must
  // reproduce the same margin, including after scrolling away and back.
  rows[2] = row('c', 580, 880, 60);
  assert.deepEqual([...groupGaps(rows, 600, 48)], [['c', 60]]);
  assert.deepEqual([...groupGaps(rows, 900, 48)], []);
});

test('only the next group gets extra space and oversized cards stay accessible', () => {
  const rows = [row('a', 60, 300), row('editor', 320, 1420), row('c', 1460, 1700)];
  assert.deepEqual([...groupGaps(rows, 600, 48)], []);
  const banner = [row('a', 990, 1230), row('b', 1250, 1490), row('c', 1510, 1750)];
  assert.deepEqual([...groupGaps(banner, 600, 48)], [['c', 48]]);
});
