import { z } from 'zod';
import type { ProcessIdentity } from './processes';
import { runStateSchema, terminalSizeSchema, type CommandCheck, type Run, type RunEvent } from './run';

export type TerminalEvent =
  | RunEvent
  | { kind: 'title'; runId: string; title: string }
  | { kind: 'stopping'; runId: string };

export const runSchema: z.ZodType<Run> = z.object({
  id: z.string(),
  state: runStateSchema,
  pid: z.number().exactOptional(),
  title: z.string().exactOptional(),
});
export const commandCheckSchema: z.ZodType<CommandCheck> = z.discriminatedUnion('available', [
  z.object({ available: z.literal(true), path: z.string() }),
  z.object({ available: z.literal(false), message: z.string() }),
]);
export const completionSchema = z.void();

const terminalEventSchema: z.ZodType<TerminalEvent> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('title'), runId: z.string(), title: z.string() }),
  z.object({ kind: z.literal('output'), runId: z.string(), data: z.string() }),
  z.object({ kind: z.literal('started'), run: runSchema }),
  z.object({ kind: z.literal('stopping'), runId: z.string() }),
  z.object({ kind: z.literal('exit'), runId: z.string() }),
]);
const processIdentitySchema: z.ZodType<ProcessIdentity> = z.object({
  pid: z.number(),
  parentPid: z.number(),
  startedAt: z.string(),
  ownerId: z.string().exactOptional(),
});

const runStartSchema = z.object({
  id: z.string(),
  directory: z.string(),
  command: z.object({ command: z.string(), args: z.array(z.string()) }),
  extraEnvironment: z.record(z.string(), z.string()),
});
export type RunStart = z.infer<typeof runStartSchema>;

const requestIdSchema = z.number();
const hostOperationSchema = z.discriminatedUnion('operation', [
  z.object({ id: requestIdSchema, operation: z.literal('start'), value: runStartSchema }),
  z.object({ id: requestIdSchema, operation: z.literal('check-command'), value: z.string() }),
  z.object({
    id: requestIdSchema,
    operation: z.literal('input'),
    value: z.object({ runId: z.string(), input: z.string() }),
  }),
  z.object({
    id: requestIdSchema,
    operation: z.literal('resize'),
    value: terminalSizeSchema.extend({ runId: z.string() }),
  }),
  z.object({ id: requestIdSchema, operation: z.literal('stop'), value: z.object({ runId: z.string() }) }),
  z.object({ id: requestIdSchema, operation: z.literal('shutdown') }),
]);
export type HostOperation = z.infer<typeof hostOperationSchema>;
export const hostRequestSchema = z.union([
  hostOperationSchema,
  z.object({
    operation: z.literal('output-consumed'),
    value: z.object({ runId: z.string(), characterCount: z.number() }),
  }),
]);
export type HostRequest = z.infer<typeof hostRequestSchema>;
export const findRequestId = (value: unknown) => z.object({ id: requestIdSchema }).safeParse(value).data?.id;

export const hostReportSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('event'), event: terminalEventSchema }),
  z.object({ kind: z.literal('processes'), processes: z.array(processIdentitySchema) }),
  z.object({ kind: z.literal('failure'), message: z.string() }),
  z.object({ kind: z.literal('reply'), id: requestIdSchema, result: z.unknown().optional() }),
  z.object({ kind: z.literal('error'), id: requestIdSchema, message: z.string() }),
]);
export type HostReport = z.infer<typeof hostReportSchema>;
