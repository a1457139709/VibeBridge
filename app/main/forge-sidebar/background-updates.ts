export const updateIntervalMs = 5 * 60_000;

export class BackgroundUpdates {
  private runningUpdatesByProject = new Map<string, Promise<void>>();
  private schedule: ReturnType<typeof setInterval> | null = null;
  constructor(private updateProject: (projectId: string) => Promise<void>) {}

  updateNowAndSchedule(projectId: string | null) {
    if (this.schedule) clearInterval(this.schedule);
    this.schedule = null;
    if (projectId === null) return Promise.resolve();
    this.schedule = setInterval(() => void this.ensureUpdateRunning(projectId), updateIntervalMs);
    this.schedule.unref();
    return this.ensureUpdateRunning(projectId);
  }
  private ensureUpdateRunning(projectId: string) {
    const runningUpdate = this.runningUpdatesByProject.get(projectId);
    if (runningUpdate) return runningUpdate;
    const updatePromise = this.updateProject(projectId).finally(() => {
      if (this.runningUpdatesByProject.get(projectId) === updatePromise) this.runningUpdatesByProject.delete(projectId);
    });
    this.runningUpdatesByProject.set(projectId, updatePromise);
    return updatePromise;
  }
  discardProject(projectId: string) {
    this.runningUpdatesByProject.delete(projectId);
  }
}
