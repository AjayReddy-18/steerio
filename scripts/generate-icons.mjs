import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const svgPath = join(root, 'icons', 'icon.svg');
const outDir = join(root, 'icons');

mkdirSync(outDir, { recursive: true });

for (const size of [16, 48, 128]) {
  const out = join(outDir, `icon${size}.png`);
  execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), '-o', out, svgPath]);
  console.log('Wrote', out);
}

// Also keep a copy note for build — build copies from icons/ or generates placeholders
writeFileSync(join(outDir, '.gitkeep'), '');
