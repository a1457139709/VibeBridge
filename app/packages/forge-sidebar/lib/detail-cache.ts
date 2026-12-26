import type { DetailItem, DetailResult } from '../../../shared/forge-sidebar/sidebar-data';

const cachedDetailCount = 50;

const buildKey = (projectId: string, { kind, number }: DetailItem) => `${projectId}\n${kind}\n${number}`;

export class DetailCache {
  private resultsByItemKey = new Map<string, DetailResult>();
  private unopenedItemKeys = new Set<string>();
  private prefetchesByItemKey = new Map<string, Promise<DetailResult>>();

  hasResultOrPrefetch(projectId: string, item: DetailItem) {
    const key = buildKey(projectId, item);
    return this.resultsByItemKey.has(key) || this.prefetchesByItemKey.has(key);
  }
  findAndMarkRecent(projectId: string, item: DetailItem) {
    const key = buildKey(projectId, item);
    const cachedResult = this.resultsByItemKey.get(key);
    if (cachedResult) {
      this.resultsByItemKey.delete(key);
      this.resultsByItemKey.set(key, cachedResult);
    }
    return cachedResult;
  }
  storeEvictingOldest(projectId: string, item: DetailItem, result: DetailResult) {
    const key = buildKey(projectId, item);
    this.resultsByItemKey.delete(key);
    this.resultsByItemKey.set(key, result);
    for (const oldest of this.resultsByItemKey.keys()) {
      if (this.resultsByItemKey.size <= cachedDetailCount) break;
      this.resultsByItemKey.delete(oldest);
      this.unopenedItemKeys.delete(oldest);
    }
  }
  async storePrefetch(projectId: string, item: DetailItem, prefetchPromise: Promise<DetailResult>) {
    const key = buildKey(projectId, item);
    this.prefetchesByItemKey.set(key, prefetchPromise);
    const result = await prefetchPromise;
    if (this.prefetchesByItemKey.get(key) !== prefetchPromise) return;
    this.prefetchesByItemKey.delete(key);
    if (!result.ok) return;
    this.storeEvictingOldest(projectId, item, result);
    this.unopenedItemKeys.add(key);
  }
  markOpenedIfUnopened(projectId: string, item: DetailItem) {
    return this.unopenedItemKeys.delete(buildKey(projectId, item));
  }
  takePrefetch(projectId: string, item: DetailItem) {
    const key = buildKey(projectId, item);
    const prefetchPromise = this.prefetchesByItemKey.get(key);
    this.prefetchesByItemKey.delete(key);
    return prefetchPromise;
  }
  discardItem(projectId: string, item: DetailItem) {
    const key = buildKey(projectId, item);
    this.resultsByItemKey.delete(key);
    this.unopenedItemKeys.delete(key);
    this.prefetchesByItemKey.delete(key);
  }
  discardProject(projectId: string) {
    const isOfProject = (key: string) => key.startsWith(`${projectId}\n`);
    for (const key of this.resultsByItemKey.keys()) if (isOfProject(key)) this.resultsByItemKey.delete(key);
    for (const key of this.unopenedItemKeys) if (isOfProject(key)) this.unopenedItemKeys.delete(key);
    for (const key of this.prefetchesByItemKey.keys()) if (isOfProject(key)) this.prefetchesByItemKey.delete(key);
  }
}
