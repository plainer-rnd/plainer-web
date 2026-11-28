// Builds js/vendor/tiptap.js, the TipTap editor the day plan uses. The site has no build step, so the
// bundle is committed: run `npm run build:tiptap` after changing the TipTap versions in package.json.
// Keep TipTap on the same major version as the iPhone app's editor (TenTap), so both write the same HTML.
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const version = JSON.parse(readFileSync(new URL('../node_modules/@tiptap/core/package.json', import.meta.url))).version;

await build({
  entryPoints: [new URL('./tiptap-entry.js', import.meta.url).pathname],
  outfile: new URL('../js/vendor/tiptap.js', import.meta.url).pathname,
  bundle: true,
  format: 'esm',
  minify: true,
  target: 'es2020',
  legalComments: 'inline',
  banner: { js: `// TipTap ${version} (MIT), bundled by scripts/build-tiptap.mjs. Do not edit.` },
});
