const ignoreOutcome = (result: Promise<unknown>): Promise<void> =>
  result.then(
    () => undefined,
    () => undefined,
  );

export class SerialQueue {
  private tail: Promise<void> = Promise.resolve();
  enqueue<T>(action: () => Promise<T>): Promise<T> {
    const result = this.tail.then(action);
    this.tail = ignoreOutcome(result);
    return result;
  }
  waitUntilDrained(): Promise<void> {
    return this.tail;
  }
}
