import { isDeepStrictEqual } from 'node:util';
import type { Settings } from '../../shared/model';
import { encodeMessage } from '../../shared/messages';
import {
  buildDefaultSettings,
  findSettingsConflicts,
  settingsCategories,
  type SettingsSaveResult,
} from '../../shared/settings/settings';
import { toErrorMessage } from '../../shared/caught-error';
import { SettingsFile } from './settings-file';
import { SerialQueue } from '../../shared/serial-queue';

export interface SettingsChange {
  keys: (keyof Settings)[];
  settings: Settings;
}

export class SettingsModule {
  private listeners = new Set<(change: SettingsChange) => void>();
  private saves = new SerialQueue();
  private writeBackPromise?: Promise<void>;
  private constructor(
    private file: SettingsFile,
    private settings: Settings,
    readonly readFailure: string | undefined,
  ) {}
  static async open(dataDirectory: string) {
    const file = new SettingsFile(dataDirectory);
    try {
      return new SettingsModule(file, await file.read(), undefined);
    } catch (error) {
      return new SettingsModule(file, buildDefaultSettings(), toErrorMessage(error));
    }
  }
  get currentSettings(): Settings {
    return this.settings;
  }
  buildView() {
    return { settings: this.settings, settingsConflicts: findSettingsConflicts(this.settings) };
  }
  subscribe(listener: (change: SettingsChange) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  save(patch: Partial<Settings>): Promise<SettingsSaveResult> {
    if (this.writeBackPromise)
      return Promise.resolve({ ok: false, kind: 'unavailable', message: encodeMessage('settingsUnavailable') });
    const update = structuredClone(patch);
    return this.saves.enqueue(async () => {
      const result = await this.file.savePatch(this.settings, update);
      if (result.ok) this.replaceSettingsAndNotify(structuredClone(result.settings));
      return result;
    });
  }
  writeBackAndRefuseSaves(): Promise<void> {
    this.writeBackPromise ??= this.saves.waitUntilDrained().then(() => this.file.writeUnchecked(this.settings));
    return this.writeBackPromise;
  }
  private replaceSettingsAndNotify(nextSettings: Settings) {
    const previousSettings = this.settings;
    this.settings = nextSettings;
    const keys = settingsCategories
      .flatMap(category => category.keys)
      .filter(key => !isDeepStrictEqual(previousSettings[key], nextSettings[key]));
    if (!keys.length) return;
    for (const listener of this.listeners) listener({ keys, settings: nextSettings });
  }
}
