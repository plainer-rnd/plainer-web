import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStopId, stopUrl } from '../../js/stop-route.js';

test('parseStopId', () => {
  assert.equal(parseStopId('?id=1&stop=12'), 12);
  for (const search of ['?id=1', '?stop=', '?stop=abc', '?stop=0', '?stop=-3', '?stop=1.5']) assert.equal(parseStopId(search), null);
});

test('stopUrl keeps the other parameters', () => {
  assert.equal(stopUrl('https://x/trip/?id=7', 12), '/trip/?id=7&stop=12');
  assert.equal(stopUrl('https://x/join-shared-trip?code=abc&stop=12', null), '/join-shared-trip?code=abc');
});
