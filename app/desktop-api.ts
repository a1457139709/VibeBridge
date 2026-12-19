import { z } from 'zod';
import {
  buildReply,
  type ClientOf,
  type Reply,
  type RequestArguments,
  type ReplyResult,
  type RequestTable,
} from './packages/kit/request-table';
import { runRequests } from './packages/runs/contract';
import { dispatchRequests } from './packages/dispatch/contract';
import { sidebarsRequests } from './packages/sidebars/contract';
import { projectsRequests } from './packages/projects/contract';
import { settingsRequests } from './packages/settings/contract';
import { forgeSidebarRequests } from './packages/forge-sidebar/contract';
import type { Snapshot, WorkbenchEvent } from './snapshot';

const workbenchRequests = {
  fetchSnapshot: { arguments: z.tuple([]), reply: buildReply<Snapshot>() },
  reportRendererReady: { arguments: z.tuple([]), reply: buildReply<void>() },
  quit: { arguments: z.tuple([]), reply: buildReply<void>() },
} satisfies RequestTable;

const requestTable = {
  ...workbenchRequests,
  ...runRequests,
  ...sidebarsRequests,
  ...dispatchRequests,
  ...projectsRequests,
  ...forgeSidebarRequests,
  ...settingsRequests,
};
type DesktopRequests = typeof requestTable;
export type DesktopRequest = keyof DesktopRequests;
export type RepliedRequest = {
  [R in DesktopRequest]: DesktopRequests[R]['reply'] extends Reply<unknown> ? R : never;
}[DesktopRequest];
export type DesktopArguments<R extends DesktopRequest> = RequestArguments<DesktopRequests[R]>;
export type DesktopReply<R extends RepliedRequest> = ReplyResult<DesktopRequests[R]>;
export type DesktopAPI = ClientOf<DesktopRequests> & {
  subscribe(listener: (event: WorkbenchEvent) => void): () => void;
};
export const desktopRequests: {
  [R in DesktopRequest]: { arguments: z.ZodType<DesktopArguments<R>>; reply: DesktopRequests[R]['reply'] };
} = requestTable;
const isDesktopRequest = (key: string): key is DesktopRequest => Object.hasOwn(requestTable, key);
export const isRepliedRequest = (request: DesktopRequest): request is RepliedRequest =>
  desktopRequests[request].reply.expected;
export const desktopRequestNames = Object.keys(requestTable).filter(isDesktopRequest);
export const repliedRequestNames = desktopRequestNames.filter(isRepliedRequest);
export const toDesktopChannel = (request: DesktopRequest) => `workbench:${request}`;
export const workbenchEventChannel = 'workbench:event';
declare global {
  interface Window {
    workbench: DesktopAPI;
  }
}
