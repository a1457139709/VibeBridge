export type ProcessingState = 'ready' | 'busy' | 'needs-input' | 'done' | 'error';

export const attentionStates: ProcessingState[] = ['needs-input', 'done', 'error'];
