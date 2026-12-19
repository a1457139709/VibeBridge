import { fromPartial } from '@total-typescript/shoehorn';
import type { SettingsClient } from '../../contract';

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

type SettingsWorkbench = SettingsClient & { quit(): Promise<void> };

export function provideWorkbench(methods: Partial<SettingsWorkbench>) {
  window.workbench = fromPartial(
    new Proxy(methods, {
      get(target, key) {
        if (key in target) return Reflect.get(target, key);
        throw new Error(`Unexpected workbench call: ${String(key)}`);
      },
    }),
  );
}
