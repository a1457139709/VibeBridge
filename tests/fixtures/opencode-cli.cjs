const readline = require('node:readline');
const net = require('node:net');
const { join, resolve } = require('node:path');
const { homedir } = require('node:os');
const { statSync } = require('node:fs');
const { pathToFileURL } = require('node:url');

const args = process.argv.slice(2);
const valueOptions = ['--prompt', '-p', '--session', '-s', '--server', '--url'];
const boundary = args.includes('--') ? args.indexOf('--') : args.length;
const directory = args
  .slice(0, boundary)
  .find((arg, index, options) => !arg.startsWith('-') && !valueOptions.includes(options[index - 1]));
if (directory !== undefined && !statSync(directory, { throwIfNoEntry: false })?.isDirectory()) {
  console.error(`No directory or command named "${directory}"`);
  process.exit(1);
}
const handlers = new Map();
const stored = new Map();
const sessions = new Map();
const active = new Map();
const jobs = new Map();
const route = args.includes('--continue') ? { type: 'session', sessionID: 'dummy' } : { type: 'home' };
const settledStatus = {
  'session.execution.started': 'running',
  'session.execution.succeeded': 'idle',
  'session.execution.failed': 'idle',
  'session.execution.interrupted': 'idle',
};

const context = {
  data: {
    on(type, handler) {
      const list = handlers.get(type) ?? new Set();
      list.add(handler);
      handlers.set(type, list);
      return () => list.delete(handler);
    },
    session: {
      get: id => sessions.get(id),
      root,
      family: id => [...sessions.keys()].filter(member => root(member) === root(id)),
      status: id => active.get(id) ?? 'idle',
      sync: id =>
        new Promise((resolve, reject) =>
          setImmediate(() => {
            const info = stored.get(id);
            if (!info) return reject(new Error(`Session not found: ${id}`));
            sessions.set(id, info);
            resolve();
          }),
        ),
    },
    job: {
      list: id => [...jobs.values()].filter(job => root(job.sessionID) === id),
    },
  },
  ui: { router: { current: () => route } },
};

function root(id) {
  let current = id;
  const seen = new Set([id]);
  for (let parent = sessions.get(id)?.parentID; parent && !seen.has(parent); parent = sessions.get(parent)?.parentID) {
    seen.add(parent);
    current = parent;
  }
  return current;
}

function showTitle() {
  const title = route.type === 'session' ? sessions.get(route.sessionID)?.title : undefined;
  process.stdout.write(`\x1b]0;${title ? `OC | ${title}` : 'OpenCode'}\x07`);
}

function navigate(destination) {
  for (const key of Object.keys(route)) delete route[key];
  Object.assign(route, destination);
  showTitle();
}

function emit(event) {
  const status = settledStatus[event.type];
  if (status) active.set(event.data.sessionID, status);
  if (event.type === 'experimental.job.updated') {
    const { info } = event.data;
    if (info.status === 'running') jobs.set(info.id, info);
    else jobs.delete(info.id);
  }
  for (const handler of handlers.get(event.type) ?? []) handler({ id: `evt_${event.type}`, ...event });
}

function closedPort() {
  return new Promise(resolve => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function load() {
  if (args.includes('--unreachable-reporting')) {
    const reporting = JSON.parse(process.env.VIBEBRIDGE_STATUS_CONTEXT);
    reporting.url = `http://127.0.0.1:${await closedPort()}/events`;
    process.env.VIBEBRIDGE_STATUS_CONTEXT = JSON.stringify(reporting);
  }
  let plugins;
  try {
    plugins = JSON.parse(process.env.OPENCODE_CLI_CONFIG_CONTENT ?? '{}').plugins ?? [];
  } catch {
    plugins = [];
  }
  if (args.includes('--skip-loading')) return;
  const configDirectory =
    process.env.OPENCODE_CONFIG_DIR || join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'opencode');
  for (const entry of plugins) {
    if (typeof entry !== 'string' || !/^(\.\.?\/|\/)/.test(entry)) continue;
    try {
      const plugin = (await import(pathToFileURL(join(resolve(configDirectory, entry), 'tui.js')).href)).default;
      if (typeof plugin?.id !== 'string' || !plugin.id || typeof plugin.setup !== 'function')
        throw new Error('Invalid V2 TUI plugin module');
      await plugin.setup(context);
      console.log(`PLUGIN-LOADED:${entry}`);
    } catch (error) {
      console.log(`PLUGIN-FAILED:${entry}:${error.message}`);
    }
  }
}

showTitle();
let pending = load().then(() => console.log('CLI-DOUBLE-READY'));
let typed = '';
readline.createInterface({ input: process.stdin }).on('line', entered => {
  const line = entered.replace(/\x1b\[200~[\s\S]*?\x1b\[201~/gu, pasted => {
    typed += pasted;
    return '';
  });
  if (!line) {
    typed += '\r';
    return;
  }
  pending = pending
    .then(() => {
      const message = JSON.parse(line);
      if (message.typed) console.log(`TYPED:${JSON.stringify(typed)}`);
      if (message.context) console.log(`CONTEXT:${process.env.VIBEBRIDGE_STATUS_CONTEXT}`);
      if (message.arguments) console.log(`ARGUMENTS:${JSON.stringify(args)}`);
      if (message.configuration) console.log(`CONFIGURATION:${process.env.OPENCODE_CLI_CONFIG_CONTENT}`);
      if (message.session) {
        const { status, ...info } = message.session;
        stored.set(info.id, { ...stored.get(info.id), ...info });
        if (!message.unloaded) sessions.set(info.id, stored.get(info.id));
        if (status) active.set(info.id, status);
        showTitle();
      }
      if (message.route) navigate(message.route);
      if (message.job) emit({ type: 'experimental.job.updated', data: { info: message.job } });
      if (message.payload) emit(message.payload);
      if (message.output) console.log(message.output);
      console.log(`ACK:${message.id}`);
    })
    .catch(error => {
      console.error(error);
      process.exitCode = 1;
    });
});
