import { spawnSync } from 'node:child_process';
import { chmod, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

if (!existsSync('node_modules/electron/path.txt')) {
  const { status } = spawnSync(process.execPath, ['node_modules/electron/install.js'], { stdio: 'inherit' });
  if (status !== 0) process.exit(status ?? 1);
}

const prebuilds = 'node_modules/node-pty/prebuilds';
for (const platform of await readdir(prebuilds).catch(() => [])) {
  if (platform.startsWith('darwin-')) await chmod(join(prebuilds, platform, 'spawn-helper'), 0o755);
}
