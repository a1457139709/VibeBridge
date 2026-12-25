export function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function findErrorCode(error: unknown): unknown {
  return error instanceof Error && 'code' in error ? error.code : undefined;
}

export async function cleanUpAfterFailure(cleanupPromise: Promise<unknown>): Promise<void> {
  await cleanupPromise.then(
    () => undefined,
    () => undefined,
  );
}
