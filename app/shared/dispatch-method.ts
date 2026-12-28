import { z } from 'zod';
import type { MessageId } from './messages';

export const dispatchMethodSchema = z.enum(['submit', 'fill']);
export type DispatchMethod = z.infer<typeof dispatchMethodSchema>;
export const DispatchMethod = dispatchMethodSchema.enum;
export const defaultDispatchMethod: DispatchMethod = DispatchMethod.submit;

export const dispatchMethodMessageIds = {
  submit: 'methodSubmit',
  fill: 'methodFill',
} as const satisfies Record<DispatchMethod, MessageId>;
