import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

const mainCheckout = git('worktree', 'list', '--porcelain')
  .split('\n')[0]
  .replace(/^worktree /, '');
const hooks = join(mainCheckout, '.husky', '_');

if (existsSync(hooks)) git('config', 'core.hooksPath', hooks);
