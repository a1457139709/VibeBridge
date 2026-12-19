import { isDeepStrictEqual } from 'node:util';
import type { Settings } from '../shared/model';
import { encodeMessage } from '../packages/localization/messages';
import {
  buildDefaultSettings,
  findSettingsConflicts,
  settingsCategories,
  type SettingsSaveResult,
} from '../shared/settings/settings';
import { toErrorMessage } from '../packages/kit/caught-error';
import { SettingsFile } from './settings-file';
import { SerialQueue } from '../packages/kit/serial-queue';

export interface SettingsChange {
  keys: (keyof Settings)[];
  settings: Settings;
}

export class SettingsModule {
  private listeners = new Set<(change: SettingsChange) => void>();
  private saves = new SerialQueue();
  private writingBack?: Promise<void>;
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
  get current(): Settings {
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
    if (this.writingBack)
      return Promise.resolve({ ok: false, kind: 'unavailable', message: encodeMessage('settingsUnavailable') });
    const update = structuredClone(patch);
    return this.saves.enqueue(async () => {
      const result = await this.file.savePatch(this.settings, update);
      if (result.ok) this.replaceSettingsAndNotify(structuredClone(result.settings));
      return result;
    });
  }
  writeBackAndRefuseSaves(): Promise<void> {
    this.writingBack ??= this.saves.waitUntilDrained().then(() => this.file.writeUnchecked(this.settings));
    return this.writingBack;
  }
  private replaceSettingsAndNotify(next: Settings) {
    const previous = this.settings;
    this.settings = next;
    const keys = settingsCategories
      .flatMap(category => category.keys)
      .filter(key => !isDeepStrictEqual(previous[key], next[key]));
    if (!keys.length) return;
    for (const listener of this.listeners) listener({ keys, settings: next });
  }
}
