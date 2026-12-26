import { spawn } from 'node:child_process';
import { join } from 'node:path';

export interface ReportingContext {
  url: string;
  runId: string;
  agent: string;
  token: string;
}

interface ReporterRun {
  file: string;
  event: string;
  input: string | Buffer;
  context: ReportingContext;
}

export function runReporter({ file, event, input, context }: ReporterRun) {
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [join(__dirname, file), event], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', VIBEBRIDGE_STATUS_CONTEXT: JSON.stringify(context) },
    });
    let output = '';
    child.stdout.on('data', data => (output += data));
    child.stderr.on('data', data => (output += data));
    child.once('error', reject);
    child.once('close', code => resolve({ code, output }));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}
