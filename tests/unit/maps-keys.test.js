const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const load = () => import('../../scripts/maps-keys.mjs');
const config = fs.readFileSync(path.join(__dirname, '../../js/config.js'), 'utf8');
const line = (source, name) => source.match(new RegExp(`\\n  ${name}: \\{ apiKey: '([^']*)', mapId: '([^']*)' \\}`)).slice(1);

test('the Netlify build puts each environment’s key and map ID into the site’s config', async () => {
  const { withMapsKeys } = await load();
  const built = withMapsKeys(config, { MAPS_WEB_KEY_PROD: 'prod-key_1', MAPS_MAP_ID_PROD: 'abc123', MAPS_WEB_KEY_DEV: 'dev-key' });
  assert.deepEqual(line(built, 'prod'), ['prod-key_1', 'abc123']);
  assert.deepEqual(line(built, 'dev'), ['dev-key', 'DEMO_MAP_ID']);
});

test('without the variables the config is left as it is', async () => {
  const { withMapsKeys } = await load();
  assert.equal(withMapsKeys(config, {}), config);
});

test('a half-set or malformed Prod value stops the build', async () => {
  const { withMapsKeys } = await load();
  assert.throws(() => withMapsKeys(config, { MAPS_WEB_KEY_PROD: 'k' }), /MAPS_MAP_ID_PROD/);
  assert.throws(() => withMapsKeys(config, { MAPS_MAP_ID_PROD: 'm' }), /MAPS_WEB_KEY_PROD/);
  assert.throws(() => withMapsKeys(config, { MAPS_WEB_KEY_DEV: "x', evil: '" }), /MAPS_WEB_KEY_DEV/);
});
