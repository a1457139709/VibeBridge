import type { DetailResult } from '../../shared/forge/sidebar-data';
import type { DetailItem } from '../../packages/forge/contract';

const detailsCached = 50;

const buildKey = (projectId: string, { kind, number }: DetailItem) => `${projectId}\n${kind}\n${number}`;

export class DetailCache {
  private results = new Map<string, DetailResult>();
  private unopened = new Set<string>();
  private prefetches = new Map<string, Promise<DetailResult>>();

  hasResultOrPrefetch(projectId: string, item: DetailItem) {
    const key = buildKey(projectId, item);
    return this.results.has(key) || this.prefetches.has(key);
  }
  findAndMarkRecent(projectId: string, item: DetailItem) {
    const key = buildKey(projectId, item);
    const cached = this.results.get(key);
    if (cached) {
      this.results.delete(key);
      this.results.set(key, cached);
    }
    return cached;
  }
  storeEvictingOldest(projectId: string, item: DetailItem, result: DetailResult) {
    const key = buildKey(projectId, item);
    this.results.delete(key);
    this.results.set(key, result);
    for (const oldest of this.results.keys()) {
      if (this.results.size <= detailsCached) break;
      this.results.delete(oldest);
      this.unopened.delete(oldest);
    }
  }
  async storePrefetch(projectId: string, item: DetailItem, read: Promise<DetailResult>) {
    const key = buildKey(projectId, item);
    this.prefetches.set(key, read);
    const result = await read;
    if (this.prefetches.get(key) !== read) return;
    this.prefetches.delete(key);
    if (!result.ok) return;
    this.storeEvictingOldest(projectId, item, result);
    this.unopened.add(key);
  }
  markOpenedIfUnopened(projectId: string, item: DetailItem) {
    return this.unopened.delete(buildKey(projectId, item));
  }
  takePrefetch(projectId: string, item: DetailItem) {
    const key = buildKey(projectId, item);
    const read = this.prefetches.get(key);
    this.prefetches.delete(key);
    return read;
  }
  discardItem(projectId: string, item: DetailItem) {
    const key = buildKey(projectId, item);
    this.results.delete(key);
    this.unopened.delete(key);
    this.prefetches.delete(key);
  }
  discardProject(projectId: string) {
    const ofProject = (key: string) => key.startsWith(`${projectId}\n`);
    for (const key of this.results.keys()) if (ofProject(key)) this.results.delete(key);
    for (const key of this.unopened) if (ofProject(key)) this.unopened.delete(key);
    for (const key of this.prefetches.keys()) if (ofProject(key)) this.prefetches.delete(key);
  }
}
