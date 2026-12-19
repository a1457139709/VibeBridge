const { parse } = require('smol-toml');
const { spawn } = require('node:child_process');
const readline = require('node:readline');

const hooks = {};
const args = process.argv.slice(2);
for (let index = 0; index < args.length; index++) {
  const arg = args[index];
  let value;
  if (arg === '-c' || arg === '--config') {
    index++;
    value = args[index];
  } else {
    const prefix = ['--config=', '-c=', '-c'].find(candidate => arg.startsWith(candidate));
    if (prefix !== undefined) value = arg.slice(prefix.length);
  }
  if (!value) continue;
  const config = parse(value);
  if (config.hooks) Object.assign(hooks, config.hooks);
}
const session = `session-${process.pid}`;
function runHook(handler, input) {
  return new Promise(resolve => {
    const child = spawn('/bin/sh', ['-c', handler.command], { stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    let timedOut = false;
    const timer =
      handler.timeout &&
      setTimeout(() => {
        timedOut = true;
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch (error) {
          if (error.code !== 'ESRCH') throw error;
        }
      }, handler.timeout * 1000);
    child.stdout.on('data', data => process.stdout.write(data));
    child.stderr.on('data', data => process.stderr.write(data));
    child.stdin.on('error', () => {});
    child.once('error', error => {
      clearTimeout(timer);
      resolve(`HOOK-FAILED:${error.message}`);
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (timedOut) resolve(`HOOK-TIMEOUT:${handler.timeout}s`);
      else resolve(code === 0 ? undefined : `HOOK-FAILED:${signal ?? `exit ${code}`}`);
    });
    child.stdin.end(JSON.stringify(input));
  });
}
async function emit(payload) {
  const input = {
    session_id: session,
    cwd: process.cwd(),
    transcript_path: null,
    model: 'fixture',
    permission_mode: 'default',
    ...payload,
  };
  const handlers = (hooks[input.hook_event_name] || []).flatMap(group => group.hooks);
  for (const problem of await Promise.all(handlers.map(handler => runHook(handler, input))))
    if (problem) console.log(problem);
}
let pending = emit({ hook_event_name: 'SessionStart', source: 'startup' }).then(() => console.log('CLI-DOUBLE-READY'));
readline.createInterface({ input: process.stdin }).on('line', line => {
  pending = pending
    .then(async () => {
      const message = JSON.parse(line);
      if (message.context) console.log(`CONTEXT:${process.env.VIBEBRIDGE_STATUS_CONTEXT}`);
      if (message.payload)
        await emit(message.oversized ? { ...message.payload, session_id: 'x'.repeat(70000) } : message.payload);
      if (message.output) console.log(message.output);
      console.log(`ACK:${message.id}`);
    })
    .catch(error => {
      console.error(error);
      process.exitCode = 1;
    });
});
