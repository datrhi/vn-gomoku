import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';

// Select exactly the version we uploaded, even if another operator uploads later.
const tag = `release-${randomUUID()}`;
const wrangler = new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url);
for (const args of [
  ['versions', 'upload', '--tag', tag],
  ['versions', 'deploy', '--version-tag', `${tag}@100`, '--yes'],
]) {
  const result = spawnSync(process.execPath, [wrangler.pathname, ...args], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
