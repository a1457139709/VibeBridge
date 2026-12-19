import { fromPartial } from '@total-typescript/shoehorn';
import type { DesktopAPI } from '../../../app/desktop-api';

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

export function provideWorkbench(methods: Partial<DesktopAPI>) {
  window.workbench = fromPartial<DesktopAPI>(
    new Proxy(methods, {
      get(target, key) {
        if (key in target) return Reflect.get(target, key);
        throw new Error(`Unexpected workbench call: ${String(key)}`);
      },
    }),
  );
}
