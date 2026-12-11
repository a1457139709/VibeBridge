const { spawn } = require('node:child_process');
const { readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const readline = require('node:readline');

const args = process.argv.slice(2);
const valueOptions = ['--plugins', '-i', '--model'];
const boundary = args.includes('--') ? args.indexOf('--') : args.length;
let plugins;
let instruction;
for (let index = 0; index < boundary; index++) {
  const arg = args[index];
  if (valueOptions.includes(arg)) {
    const value = args[++index];
    if (arg === '--plugins') plugins = value;
    if (arg === '-i') instruction = value;
  } else if (!arg.startsWith('-')) {
    console.error(`Error: unexpected argument '${arg}'`);
    process.exit(1);
  }
}

function installedHandlers() {
  const handlers = [];
  let entries = [];
  try {
    entries = readdirSync(plugins, { withFileTypes: true });
  } catch {
    entries = [];
  }
  for (const entry of entries.filter(entry => entry.isDirectory())) {
    const root = join(plugins, entry.name);
    let groups = {};
    try {
      groups = JSON.parse(readFileSync(join(root, 'hooks.json'), 'utf8'));
    } catch {
      groups = {};
    }
    for (const group of Object.values(groups))
      for (const [event, entries] of Object.entries(group))
        for (const configured of entries)
          handlers.push(
            ...(configured.hooks ?? [configured]).map(handler => ({
              root,
              event,
              matcher: configured.hooks ? configured.matcher : undefined,
              handler,
            })),
          );
  }
  return handlers;
}

const handlers = installedHandlers();
const conversation = `conversation-${process.pid}`;
let started = false;
let invocations = 0;
let lastUserInput = '';

const matches = (matcher, toolName) =>
  matcher === undefined || matcher === '' || matcher === '*' || new RegExp(matcher).test(toolName ?? '');

function runHook({ root, handler }, input) {
  return new Promise(resolve => {
    const child = spawn('/bin/sh', ['-c', handler.command], {
      cwd: root,
      env: { ...process.env, PLUGIN_ROOT: root, PLUGIN_DATA: join(root, '.data') },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    const timer = setTimeout(() => {
      console.log(`HOOK-TIMEOUT:${handler.command}`);
      child.kill('SIGKILL');
    }, handler.timeout * 1000);
    child.stdout.on('data', data => (stdout += data));
    child.stderr.on('data', data => console.log(`HOOK-STDERR:${data}`));
    child.once('error', error => console.log(`HOOK-FAILED:${error.message}`));
    child.once('close', code => {
      clearTimeout(timer);
      if (code !== 0) console.log(`HOOK-FAILED:${code}`);
      let answer;
      try {
        answer = JSON.parse(stdout);
      } catch {
        answer = undefined;
      }
      if (!answer || typeof answer !== 'object' || Array.isArray(answer))
        console.log(`HOOK-FAILED:output is not a JSON object: ${JSON.stringify(stdout)}`);
      resolve();
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

async function emit(event, payload = {}, malformed = false) {
  const input = JSON.stringify({
    conversationId: conversation,
    rootConversationId: conversation,
    workspacePaths: [process.cwd()],
    transcriptPath: join(process.cwd(), '.transcript.jsonl'),
    artifactDirectoryPath: join(process.cwd(), '.artifacts'),
    modelName: 'double-model',
    lastUserInput,
    hookEventName: event,
    cwd: process.cwd(),
    ...payload,
  });
  const selected = handlers.filter(
    entry => entry.event === event && matches(entry.matcher, payload.toolCall && payload.toolCall.name),
  );
  await Promise.all(selected.map(entry => runHook(entry, malformed ? '{' : input)));
}

async function submit(prompt) {
  lastUserInput = prompt;
  if (!started) {
    started = true;
    await emit('SessionStart');
  }
  await emit('PreInvocation', { invocationNum: invocations++, initialNumSteps: 1 });
}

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
      if (message.arguments) console.log(`ARGUMENTS:${JSON.stringify(args)}`);
      if (message.prompt !== undefined) await submit(message.prompt);
      if (message.hook) await emit(message.hook, message.payload, message.malformed);
      if (message.output) console.log(message.output);
      console.log(`ACK:${message.id}`);
    })
    .catch(error => {
      console.error(error);
      process.exitCode = 1;
    });
});
