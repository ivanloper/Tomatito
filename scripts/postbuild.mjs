import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const standaloneDir = path.join(root, '.next', 'standalone');

if (!fs.existsSync(standaloneDir)) {
  console.log('[postbuild] .next/standalone not found; skipping asset sync.');
  process.exit(0);
}

function copyDirIfExists(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, { recursive: true, force: true });
  console.log(`[postbuild] Copied ${path.relative(root, src)} -> ${path.relative(root, dest)}`);
}

copyDirIfExists(
  path.join(root, '.next', 'static'),
  path.join(standaloneDir, '.next', 'static')
);

copyDirIfExists(
  path.join(root, 'public'),
  path.join(standaloneDir, 'public')
);
