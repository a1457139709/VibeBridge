const { spawn } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const readline = require('node:readline');

const args = process.argv.slice(2);
const valueOptions = ['--plugin-dir', '-i', '--interactive', '--model'];
const boundary = args.includes('--') ? args.indexOf('--') : args.length;
const pluginDirectories = [];
let instruction;
for (let index = 0; index < boundary; index++) {
  const arg = args[index];
  if (valueOptions.includes(arg)) {
    const value = args[++index];
    if (arg === '--plugin-dir') pluginDirectories.push(value);
    if (arg === '-i' || arg === '--interactive') instruction = value;
  } else if (!arg.startsWith('-')) {
    console.error(`error: Invalid command format: unexpected argument '${arg}'`);
    process.exit(1);
  }
}
const hooks = {};
for (const directory of pluginDirectories) {
  let configured = {};
  try {
    configured = JSON.parse(readFileSync(join(directory, 'hooks.json'), 'utf8')).hooks ?? {};
  } catch {
    configured = {};
  }
  for (const [event, handlers] of Object.entries(configured)) hooks[event] = [...(hooks[event] ?? []), ...handlers];
}

let session = `session-${process.pid}`;
const startedSessions = new Set();
let title;
const writeTitle = () => process.stdout.write(`\x1b]0;${title ? `${title} - GitHub Copilot` : 'GitHub Copilot'}\x07`);

function runHook(handler, input) {
  return new Promise(resolve => {
    const child = spawn('/bin/sh', ['-c', handler.bash], { stdio: ['pipe', 'pipe', 'pipe'] });
    const timer = setTimeout(() => {
      console.log(`HOOK-TIMEOUT:${handler.bash}`);
      child.kill('SIGKILL');
    }, handler.timeoutSec * 1000);
    child.stdout.on('data', data => console.log(`HOOK-OUTPUT:${data}`));
    child.stderr.on('data', data => console.log(`HOOK-OUTPUT:${data}`));
    child.once('error', error => console.log(`HOOK-FAILED:${error.message}`));
    child.once('close', code => {
      clearTimeout(timer);
      if (code !== 0) console.log(`HOOK-FAILED:${code}`);
      resolve();
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

async function emit(event, payload = {}, malformed = false) {
  if (args.includes('--disable-all-hooks')) return;
  const input = JSON.stringify({ sessionId: session, timestamp: Date.now(), cwd: process.cwd(), ...payload });
  await Promise.all((hooks[event] ?? []).map(handler => runHook(handler, malformed ? '{' : input)));
}

async function submit(prompt) {
  if (!startedSessions.has(session)) {
    startedSessions.add(session);
    await emit('sessionStart', { source: 'new', initialPrompt: prompt });
  }
  await emit('userPromptSubmitted', { prompt });
  if (!title) {
    title = prompt;
    writeTitle();
  }
}

writeTitle();
let pending = (instruction === undefined ? Promise.resolve() : submit(instruction)).then(() => {
  if (instruction !== undefined) console.log(`INSTRUCTION:${JSON.stringify(instruction)}`);
  console.log('CLI-DOUBLE-READY');
});
let typed = '';
readline.createInterface({ input: process.stdin }).on('line', entered => {
  const pastes = [];
  const line = entered.replace(/\x1b\[200~([\s\S]*?)\x1b\[201~/gu, (pasted, text) => {
    typed += pasted;
    pastes.push(text);
    return '';
  });
  if (!line) {
    typed += '\r';
    pending = pending.then(() => submit(pastes.join('')));
    return;
  }
  pending = pending
    .then(async () => {
      const message = JSON.parse(line);
      if (message.typed) console.log(`TYPED:${JSON.stringify(typed)}`);
      if (message.context) console.log(`CONTEXT:${process.env.VIBEBRIDGE_STATUS_CONTEXT}`);
      if (message.arguments) console.log(`ARGUMENTS:${JSON.stringify(args)}`);
      if (message.session) session = message.session;
      if (message.prompt !== undefined) await submit(message.prompt);
      if (message.notification !== undefined)
        await emit('userPromptSubmitted', {
          prompt: `<system_notification>${message.notification}</system_notification>`,
        });
      if (message.hook === 'sessionStart') startedSessions.add(session);
      if (message.hook)
        await emit(
          message.hook,
          message.subAgent ? { ...message.payload, parentAgentId: message.subAgent } : message.payload,
          message.malformed,
        );
      if (message.output) console.log(message.output);
      console.log(`ACK:${message.id}`);
    })
    .catch(error => {
      console.error(error);
      process.exitCode = 1;
    });
});
