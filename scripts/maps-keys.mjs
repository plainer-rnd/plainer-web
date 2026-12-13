// Netlify build step: fills the Google Maps keys into the built js/config.js from the site's environment
// variables, so they are not committed to this public repository. They are still visible to visitors, like any
// browser key; Google limits each to our domains. Usage: node scripts/maps-keys.mjs build/js/config.js
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const VALID = /^[A-Za-z0-9_-]+$/;

function read(env, name) {
  const value = (env[name] || '').trim();
  if (value && !VALID.test(value)) throw new Error(`${name} has characters a key or map ID cannot have`);
  return value;
}

function fill(source, name, apiKey, mapId) {
  const line = new RegExp(`^  ${name}: \\{ apiKey: '[^']*', mapId: '[^']*' \\},.*$`, 'm');
  if (!line.test(source)) throw new Error(`js/config.js has no Maps line for ${name}`);
  return source.replace(line, `  ${name}: { apiKey: '${apiKey}', mapId: '${mapId}' },`);
}

export function withMapsKeys(source, env) {
  const prodKey = read(env, 'MAPS_WEB_KEY_PROD');
  const prodMapId = read(env, 'MAPS_MAP_ID_PROD');
  const devKey = read(env, 'MAPS_WEB_KEY_DEV');
  if (prodKey && !prodMapId) throw new Error('MAPS_MAP_ID_PROD is not set');
  if (prodMapId && !prodKey) throw new Error('MAPS_WEB_KEY_PROD is not set');

  let result = source;
  if (prodKey) result = fill(result, 'prod', prodKey, prodMapId);
  // DEMO_MAP_ID is Google's map ID for trying things out.
  if (devKey) result = fill(result, 'dev', devKey, 'DEMO_MAP_ID');
  return result;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const file = process.argv[2];
  writeFileSync(file, withMapsKeys(readFileSync(file, 'utf8'), process.env));
}
