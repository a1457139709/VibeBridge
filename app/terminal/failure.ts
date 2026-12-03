import { writeFile } from 'node:fs/promises';

interface Failure {
  source: 'main' | 'terminal';
  message: string;
  cleanupError?: unknown;
}

export async function recordFailure(file: string, { source, message, cleanupError }: Failure) {
  await writeFile(
    file,
    JSON.stringify(
      {
        time: new Date().toISOString(),
        source,
        message: message.slice(0, 2048),
        cleanupError: cleanupError ? String(cleanupError).slice(0, 2048) : undefined,
      },
      null,
      2,
    ),
  );
}
