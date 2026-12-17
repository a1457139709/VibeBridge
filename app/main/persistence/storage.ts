import { encodeMessage, toNestedMessage } from '../../shared/messages';
import { Worker } from 'node:worker_threads';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { Sidebar, SidebarPreferences, Project } from '../../shared/model';
import type { RepositoryReference } from '../../shared/forge/forge';
import type { DispatchRecord } from '../dispatch';
import {
  completionSchema,
  storageReplySchema,
  storedContentSchema,
  type StorageMessage,
  type StorageRequest,
} from './storage-protocol';

interface PendingRequest {
  resolveResult(result: unknown): void;
  reject(error: Error): void;
}

export class ProjectStore {
  private worker: Worker;
  private sequence = 0;
  private pending = new Map<number, PendingRequest>();
  private failure?: Error;
  private constructor(directory: string) {
    this.worker = new Worker(join(__dirname, 'storage.cjs'), {
      workerData: { file: join(directory, 'projects.sqlite') },
    });
    const failed = (error: Error) => {
      this.failure = error;
      for (const request of this.pending.values()) request.reject(error);
      this.pending.clear();
    };
    this.worker.on('message', (received: unknown) => {
      const reply = storageReplySchema.safeParse(received);
      if (!reply.success) {
        failed(new Error(encodeMessage('storageReplyInvalid')));
        return;
      }
      const { data } = reply;
      const request = this.pending.get(data.id);
      this.pending.delete(data.id);
      if (data.kind === 'error')
        request?.reject(new Error(encodeMessage('projectStorageFailed', { reason: toNestedMessage(data.message) })));
      else request?.resolveResult(data.result);
    });
    this.worker.on('error', failed);
    this.worker.on('exit', () => failed(new Error(encodeMessage('projectStorageClosed'))));
  }
  static async open(directory: string) {
    await mkdir(directory, { recursive: true });
    return new ProjectStore(directory);
  }
  private requestFromWorker<T>(request: StorageRequest, result: z.ZodType<T>): Promise<T> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      const id = ++this.sequence;
      const resolveResult = (value: unknown) => {
        const parsed = result.safeParse(value);
        if (parsed.success) resolve(parsed.data);
        else reject(new Error(encodeMessage('storageReplyInvalid')));
      };
      this.pending.set(id, { resolveResult, reject });
      const sent: StorageMessage = { id, request };
      this.worker.postMessage(sent);
    });
  }
  private requestWrite(request: StorageRequest) {
    return this.requestFromWorker(request, completionSchema);
  }
  readStoredContent() {
    return this.requestFromWorker({ operation: 'load' }, storedContentSchema);
  }
  saveProject(project: Project) {
    return this.requestWrite({ operation: 'save', project });
  }
  saveRepositoryBinding(projectId: string, repository: RepositoryReference) {
    return this.requestWrite({ operation: 'bind', projectId, repository });
  }
  deleteRepositoryBinding(projectId: string) {
    return this.requestWrite({ operation: 'unbind', projectId });
  }
  appendDispatchRecord(record: DispatchRecord) {
    return this.requestWrite({ operation: 'dispatch', record });
  }
  saveSidebar(sidebar: Sidebar, preferences: SidebarPreferences) {
    return this.requestWrite({ operation: 'sidebar', sidebar, preferences });
  }
  deleteProject(id: string, nextActiveProjectId: string | null) {
    return this.requestWrite({ operation: 'delete', projectId: id, nextActiveProjectId });
  }
  saveActiveProject(id: string) {
    return this.requestWrite({ operation: 'active', projectId: id });
  }
  async close() {
    try {
      await this.requestWrite({ operation: 'close' });
    } finally {
      await this.worker.terminate();
    }
  }
}
