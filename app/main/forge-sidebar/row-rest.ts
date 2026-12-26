const restBeforeActingMs = 150;

export class RowRest {
  private resting: { cancel(): void } | null = null;

  restOn(act: (() => Promise<void>) | null) {
    this.resting?.cancel();
    this.resting = null;
    if (!act) return Promise.resolve();
    return new Promise<void>(resolveRest => {
      const timer = setTimeout(() => {
        this.resting = null;
        void act().then(resolveRest);
      }, restBeforeActingMs);
      this.resting = {
        cancel() {
          clearTimeout(timer);
          resolveRest();
        },
      };
    });
  }
}
