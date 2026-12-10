export const dispatchTargetKinds = ['new', 'panel'] as const;
export type DispatchTargetKind = (typeof dispatchTargetKinds)[number];
