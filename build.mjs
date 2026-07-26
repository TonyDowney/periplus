/* ══════════════════════════════════════════════════════════════
   Bundle the game into one HTML file with nothing outside it.

   The development copy runs unbundled through an importmap against
   vendor/, which is the version worth reading. This produces the
   version worth sending someone — and the version GitHub Pages
   serves: docs/index.html, which also opens straight off a file://
   URL with no server and no network.

   Pages is pointed at /docs rather than built in CI on purpose. A
   committed artefact cannot fail to deploy at 3am because an action
   runner changed under it.
   ══════════════════════════════════════════════════════════════ */

import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const minify = !process.argv.includes('--no-minify');

const result = await build({
  entryPoints: ['src/main.js'],
  bundle: true,
  format: 'iife',
  target: ['chrome111', 'firefox115', 'safari16'],
  minify,
  legalComments: 'none',
  write: false,
  // three's own exports map already routes "three/addons/*" at
  // "./examples/jsm/*", so no aliasing is needed here.
  loader: { '.png': 'dataurl' },
});

const js = result.outputFiles[0].text;

let html = await readFile('index.html', 'utf8');

// Swap the importmap + module entry point for the bundle itself.
// The replacement is a function, not a string: minified output contains
// `$&` and friends, which String.replace would expand as backreferences
// and paste the original importmap straight back in.
html = html.replace(
  /<script type="importmap">[\s\S]*?<\/script>\s*<script type="module" src="\.\/src\/main\.js"><\/script>/,
  () => `<script>\n${js}\n</script>`
);

if (html.includes('importmap')) {
  throw new Error('the importmap block was not replaced — check the marker in index.html');
}

await mkdir('docs', { recursive: true });
await writeFile('docs/index.html', html);
// Stop Pages running the output through Jekyll.
await writeFile('docs/.nojekyll', '');

const kb = (s) => (Buffer.byteLength(s) / 1024).toFixed(0) + ' kB';
console.log(`docs/index.html   ${kb(html)}   (js ${kb(js)}${minify ? ', minified' : ''})`);
