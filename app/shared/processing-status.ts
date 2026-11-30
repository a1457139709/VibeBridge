export type ProcessingState = 'ready' | 'busy' | 'needs-input' | 'done' | 'error';

export const attentionStates = ['needs-input', 'done', 'error'] as const satisfies readonly ProcessingState[];
