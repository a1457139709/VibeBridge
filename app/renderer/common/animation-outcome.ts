export type AnimationOutcome = 'finished' | 'cancelled';

const isAbortError = (error: unknown) =>
  typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError';

export async function awaitAnimationEnd(animation: { finished: Promise<unknown> }): Promise<AnimationOutcome> {
  try {
    await animation.finished;
    return 'finished';
  } catch (error) {
    if (isAbortError(error)) return 'cancelled';
    throw error;
  }
}
