import type { MessageId } from './messages';

export const dispatchMethods = ['submit', 'fill'] as const;
export type DispatchMethod = (typeof dispatchMethods)[number];
export const defaultDispatchMethod: DispatchMethod = 'submit';

export const invertedDispatchMethod = (method: DispatchMethod): DispatchMethod =>
  method === 'submit' ? 'fill' : 'submit';

export const dispatchMethodLabels = {
  submit: 'methodSubmit',
  fill: 'methodFill',
} as const satisfies Record<DispatchMethod, MessageId>;
