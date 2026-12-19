import type { z } from 'zod';

export interface Reply<Result> {
  readonly expected: true;
  readonly result?: Result;
}
export interface NoReply {
  readonly expected: false;
}
export const buildReply = <Result>(): Reply<Result> => ({ expected: true });
export const noReply: NoReply = { expected: false };

export interface RequestDefinition {
  readonly arguments: z.ZodType<unknown[]>;
  readonly reply: Reply<unknown> | NoReply;
}
export type RequestTable = Record<string, RequestDefinition>;

export type RequestArguments<Definition extends RequestDefinition> = z.output<Definition['arguments']>;
export type ReplyResult<Definition extends RequestDefinition> =
  Definition['reply'] extends Reply<infer Result> ? Result : never;
export type ClientOf<Table extends RequestTable> = {
  [Request in keyof Table]: (
    ...args: RequestArguments<Table[Request]>
  ) => Table[Request]['reply'] extends Reply<unknown> ? Promise<ReplyResult<Table[Request]>> : void;
};
