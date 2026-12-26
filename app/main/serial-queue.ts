const ignoreOutcome = (promise: Promise<unknown>): Promise<void> =>
  promise.then(
    () => undefined,
    () => undefined,
  );

export class SerialQueue {
  private tailPromise: Promise<void> = Promise.resolve();
  enqueue<T>(action: () => Promise<T>): Promise<T> {
    const actionPromise = this.tailPromise.then(action);
    this.tailPromise = ignoreOutcome(actionPromise);
    return actionPromise;
  }
  waitUntilDrained(): Promise<void> {
    return this.tailPromise;
  }
}
