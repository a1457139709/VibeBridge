export const dispatchPanelKinds = ['new', 'existing'] as const;
export type DispatchPanelKind = (typeof dispatchPanelKinds)[number];
