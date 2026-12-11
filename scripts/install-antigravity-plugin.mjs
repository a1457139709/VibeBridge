import { access, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { installAntigravityPlugin } from './antigravity-plugin.mjs';

const { values } = parseArgs({ options: { plugins: { type: 'string' }, app: { type: 'string' } } });
const plugins = resolve(values.plugins ?? join(homedir(), '.gemini/config/plugins'));
const location = values.app
  ? {
      electron: resolve(values.app, 'Contents/MacOS/Electron'),
      reporters: resolve(values.app, 'Contents/Resources/app/dist'),
    }
  : {
      electron: resolve(
        'node_modules/electron/dist',
        (await readFile('node_modules/electron/path.txt', 'utf8')).trim(),
      ),
      reporters: resolve('dist'),
    };
await access(location.electron);
await access(join(location.reporters, 'antigravity-reporter.cjs'));
console.log(`Installed ${await installAntigravityPlugin({ plugins, ...location })}`);
