// The app shell is listed by hand in two places: index.html preloads the viewer's modules (so a start fetches them side
// by side) and sw.js precaches them (so the rink works offline). This checks both lists against what js/main.js
// actually imports — a module added to the viewer and forgotten there would quietly put a round trip back, or break a
// cold offline start.   Run:  node tests/shell.test.mjs
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';

const root = new URL('..', import.meta.url);
const read = f => readFileSync(new URL(f, root), 'utf8');

// Everything js/main.js pulls in with static imports (dynamic import() — the editor, the config, the SDKs — is not a start-up cost).
const graph = new Set();
(function walk(f) {
  if (graph.has(f)) return;
  graph.add(f);
  for (const m of read(`js/${f}`).matchAll(/\bimport\s+(?:[^'"()]*?\sfrom\s+)?['"]\.\/([\w.-]+)['"]/g)) walk(m[1]);
})('main.js');
assert.ok(graph.has('present.js') && graph.has('core.js') && graph.size > 10, `the viewer's import graph was not found: ${[...graph]}`);
assert.ok(!graph.has('editor.js') && !graph.has('print.js'), 'the editor must not be part of the viewer\'s start (docs/requirements-routing-auth.md R4.1)');

const preloads = [...read('index.html').matchAll(/<link rel="modulepreload" href="\/js\/([\w.-]+)">/g)].map(m => m[1]);
for (const f of graph) assert.ok(preloads.includes(f), `index.html does not preload js/${f} — add <link rel="modulepreload" href="/js/${f}">`);
for (const f of preloads) {
  if (f === 'firebase-config.js') continue; // the deployment's own config: fetched by cloud.js's import(), absent on a local-only install
  assert.ok(graph.has(f), `index.html preloads js/${f}, which the viewer no longer imports at start`);
  assert.ok(existsSync(new URL(`js/${f}`, root)), `index.html preloads js/${f}, which does not exist`);
}
assert.equal(new Set(preloads).size, preloads.length, 'a module is preloaded twice');

const sw = read('sw.js');
for (const f of graph) assert.ok(sw.includes(`'./js/${f}'`), `sw.js does not precache js/${f}`);

console.log('app shell: all assertions passed');
