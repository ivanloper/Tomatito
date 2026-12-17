import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const root = process.cwd();
const port = process.env.PORT || '3000';
// Never inherit Docker/Cloud Run's container HOSTNAME (e.g. container ID or localhost),
// which causes Next.js standalone server.js to fail with ENOTFOUND or fail healthchecks.
const hostname = process.env.BIND_HOST || '0.0.0.0';
const standaloneServer = path.join(root, '.next', 'standalone', 'server.js');

const env = {
  ...process.env,
  PORT: port,
  HOSTNAME: hostname,
  NODE_ENV: 'production',
};

let child;
if (fs.existsSync(standaloneServer)) {
  console.log(`[start] Launching Next.js standalone server on ${hostname}:${port}`);
  child = spawn(process.execPath, [standaloneServer], {
    stdio: 'inherit',
    env,
  });
} else {
  console.log(`[start] Standalone server not found; falling back to next start on ${hostname}:${port}`);
  const nextBin = path.join(root, 'node_modules', '.bin', 'next');
  child = spawn(nextBin, ['start', '-H', hostname, '-p', port], {
    stdio: 'inherit',
    env,
  });
}

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
  } else {
    process.exit(code ?? 0);
  }
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    if (!child.killed) {
      child.kill(sig);
    }
  });
}
