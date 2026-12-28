import { encodeMessage, toNestedMessage } from '../../shared/messages';
import { readFile, writeFile, rename, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Settings } from '../../shared/model';

import {
  buildDefaultSettings,
  parseStoredSettings,
  settingsCategories,
  findSettingsProblems,
  type SettingsSaveResult,
} from '../../shared/settings/settings';
import { ignoreCleanupFailure, findErrorCode, toErrorMessage } from '../../shared/caught-error';
import { SerialQueue } from '../../shared/serial-queue';

export class SettingsFile {
  private writes = new SerialQueue();
  private readable = true;
  constructor(private directory: string) {}
  async read(): Promise<Settings> {
    try {
      return parseStoredSettings(JSON.parse(await readFile(join(this.directory, 'settings.json'), 'utf8')));
    } catch (error) {
      if (findErrorCode(error) === 'ENOENT') return buildDefaultSettings();
      this.readable = false;
      throw new Error(
        encodeMessage('settingsReadFailed', {
          reason: toNestedMessage(toErrorMessage(error)),
        }),
        {
          cause: error,
        },
      );
    }
  }
  writeUnchecked(settings: Settings): Promise<void> {
    return this.write(settings);
  }
  async savePatch(current: Settings, patch: Partial<Settings>): Promise<SettingsSaveResult> {
    const settings = { ...current, ...patch };
    const patchedCategoryIds = settingsCategories
      .filter(category => category.keys.some(key => key in patch))
      .map(category => category.id);
    const problems = findSettingsProblems(settings).filter(problem => patchedCategoryIds.includes(problem.category));
    if (problems.length) return { ok: false, kind: 'validation', problems };
    try {
      await this.write(settings);
      return { ok: true, settings };
    } catch (error) {
      return { ok: false, kind: 'storage', message: toErrorMessage(error) };
    }
  }
  private write(settings: Settings): Promise<void> {
    if (!this.readable) return Promise.reject(new Error(encodeMessage('settingsUnreadable')));
    const contents = JSON.stringify(settings, null, 2) + '\n';
    return this.writes.enqueue(async () => {
      const temporaryPath = join(this.directory, 'settings.json.tmp');
      try {
        await mkdir(this.directory, { recursive: true });
        await writeFile(temporaryPath, contents, { mode: 0o600, flush: true });
        await rename(temporaryPath, join(this.directory, 'settings.json'));
      } catch (error) {
        await ignoreCleanupFailure(rm(temporaryPath, { force: true }));
        throw new Error(encodeMessage('settingsWriteFailed'), { cause: error });
      }
    });
  }
}
