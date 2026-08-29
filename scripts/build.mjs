import * as esbuild from 'esbuild';
import { cpSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const dist = join(root, 'dist');
const watch = process.argv.includes('--watch');

/** @type {esbuild.BuildOptions[]} */
const builds = [
  { entryPoints: [join(root, 'src/background/service-worker.ts')], outfile: join(dist, 'service-worker.js') },
  { entryPoints: [join(root, 'src/offscreen/offscreen.ts')], outfile: join(dist, 'offscreen.js') },
  { entryPoints: [join(root, 'src/popup/popup.ts')], outfile: join(dist, 'popup.js') },
  { entryPoints: [join(root, 'src/permission/permission.ts')], outfile: join(dist, 'permission.js') },
  { entryPoints: [join(root, 'src/test/sink-test.ts')], outfile: join(dist, 'sink-test.js') },
];

function copyStatic() {
  const copies = [
    ['src/popup/popup.html', 'popup.html'],
    ['src/popup/popup.css', 'popup.css'],
    ['src/offscreen/offscreen.html', 'offscreen.html'],
    ['src/permission/permission.html', 'permission.html'],
    ['src/test/sink-test.html', 'sink-test.html'],
    ['manifest.json', 'manifest.json'],
  ];

  for (const [from, to] of copies) {
    cpSync(join(root, from), join(dist, to));
  }

  const htmlFiles = ['popup.html', 'offscreen.html', 'permission.html', 'sink-test.html'];
  for (const file of htmlFiles) {
    const path = join(dist, file);
    let html = readFileSync(path, 'utf8');
    html = html.replaceAll('.ts"', '.js"');
    writeFileSync(path, html);
  }

  mkdirSync(join(dist, 'icons'), { recursive: true });
  const png1x1 = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  for (const size of [16, 48, 128]) {
    writeFileSync(join(dist, 'icons', `icon${size}.png`), png1x1);
  }
}

const shared = {
  bundle: true,
  format: 'esm',
  target: 'chrome116',
  sourcemap: true,
  logLevel: 'info',
};

async function buildOnce() {
  rmSync(dist, { recursive: true, force: true });
  mkdirSync(dist, { recursive: true });
  await Promise.all(builds.map((b) => esbuild.build({ ...shared, ...b })));
  copyStatic();
  console.log('Build complete → dist/');
}

if (watch) {
  await buildOnce();
  const contexts = await Promise.all(
    builds.map((b) => esbuild.context({ ...shared, ...b })),
  );
  await Promise.all(contexts.map((c) => c.watch()));
  // Re-copy static on rebuild is not hooked; restart watch after HTML edits
  console.log('Watching JS bundles… (re-run build after HTML/CSS/manifest changes)');
} else {
  await buildOnce();
}
