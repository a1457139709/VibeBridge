import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fixture, until } from './support/cli-double';
import { runsOf } from './support/panel-views';
import { firstCapture } from './support/expected';

const execution = (type: string, sessionID = 'ses_root', fields: Record<string, unknown> = {}) => ({
  type: `session.execution.${type}`,
  data: { sessionID, ...fields },
});

test('the OpenCode Status Reporter projects a turn from Ready through Needs input to Done and follows the title', async () => {
  const f = await fixture('opencode', ['--model', 'provider/model']);
  try {
    const {
      launches: [{ run }],
    } = await f.create();
    const title = () => runsOf(f.workbench.snapshot()).find(item => item.id === run.id)?.title;
    const settles = (state: string) => until(() => f.state(run.id) === state);
    await settles('ready');
    await f.send(run.id, undefined, { session: { id: 'ses_root', title: 'Fix the parser' } });
    await f.send(run.id, undefined, { route: { type: 'session', sessionID: 'ses_root' } });
    await until(() => title() === 'Fix the parser');
    await f.send(run.id, execution('started'));
    await settles('busy');
    await f.send(run.id, {
      type: 'permission.asked',
      data: { id: 'per_1', sessionID: 'ses_root', action: 'bash', resources: ['rm -rf build'] },
    });
    await settles('needs-input');
    await f.send(run.id, {
      type: 'form.created',
      data: { form: { id: 'frm_1', sessionID: 'ses_root', title: 'Which target?', fields: [] } },
    });
    await f.send(run.id, {
      type: 'permission.replied',
      data: { sessionID: 'ses_root', requestID: 'per_1', reply: 'once' },
    });
    await f.send(run.id, { type: 'form.replied', data: { id: 'frm_1', sessionID: 'ses_root', answer: {} } });
    await settles('busy');
    await f.send(run.id, execution('succeeded'));
    await settles('done');
    await f.send(run.id, execution('started'));
    await f.send(run.id, execution('interrupted', 'ses_root', { reason: 'user' }));
    await settles('ready');
    await f.send(run.id, undefined, { session: { id: 'ses_root', title: 'Fix the parser and lexer' } });
    await until(() => title() === 'Fix the parser and lexer');
    await f.send(run.id, undefined, { arguments: true });
    assert.deepEqual(JSON.parse(firstCapture(f.output(run.id), /ARGUMENTS:([^\r\n]+)/)), ['--model', 'provider/model']);
  } finally {
    await f.close();
  }
});

async function rootSessionShown(f: Awaited<ReturnType<typeof fixture>>) {
  const {
    launches: [{ run }],
  } = await f.create();
  const settles = (state: string) => until(() => f.state(run.id) === state);
  await settles('ready');
  await f.send(run.id, undefined, { session: { id: 'ses_root' } });
  await f.send(run.id, undefined, { route: { type: 'session', sessionID: 'ses_root' } });
  await f.send(run.id, execution('started'));
  await settles('busy');
  const asked = () =>
    f.send(run.id, { type: 'permission.asked', data: { id: 'per_1', sessionID: 'ses_root', action: 'bash' } });
  return { run, settles, asked };
}

test('an OpenCode turn whose background job still runs stays Busy until a later execution ends without one', async () => {
  const f = await fixture('opencode');
  try {
    const { run, settles, asked } = await rootSessionShown(f);
    await f.send(run.id, undefined, { job: { id: 'job_1', sessionID: 'ses_root', kind: 'shell', status: 'running' } });
    await asked();
    await settles('needs-input');
    await f.send(run.id, execution('succeeded'));
    await settles('busy');
    await f.send(run.id, undefined, {
      job: { id: 'job_1', sessionID: 'ses_root', kind: 'shell', status: 'completed' },
    });
    await f.send(run.id, execution('started'));
    await f.send(run.id, execution('succeeded'));
    await settles('done');
  } finally {
    await f.close();
  }
});

test('an OpenCode user interrupt while a sub-agent session runs stays Busy, and its success ends no turn', async () => {
  const f = await fixture('opencode');
  try {
    const { run, settles, asked } = await rootSessionShown(f);
    await f.send(run.id, undefined, { session: { id: 'ses_child', parentID: 'ses_root' } });
    await f.send(run.id, execution('started', 'ses_child'));
    await asked();
    await settles('needs-input');
    await f.send(run.id, execution('interrupted', 'ses_root', { reason: 'user' }));
    await settles('busy');
    await asked();
    await settles('needs-input');
    await f.send(run.id, execution('succeeded', 'ses_child'));
    await f.send(run.id, execution('interrupted', 'ses_root', { reason: 'user' }));
    await settles('ready');
  } finally {
    await f.close();
  }
});

for (const [failure, args] of [
  ['a missing Status Reporter', ['--skip-loading']],
  ['a reporting address that receives nothing', ['--unreachable-reporting']],
] as const) {
  test(`with ${failure}, the OpenCode panel is Error and its terminal stays usable`, async () => {
    const f = await fixture('opencode', [...args]);
    try {
      const {
        launches: [{ run }],
      } = await f.create();
      await f.send(run.id, execution('started'));
      await f.send(run.id, undefined, { output: 'terminal still accepts input' });
      assert.ok(f.output(run.id).includes('terminal still accepts input'));
      assert.equal(f.state(run.id), 'error');
    } finally {
      await f.close();
    }
  });
}

test("the user's own OpenCode plugins still load, before the Status Reporter", async () => {
  const configDirectory = await mkdtemp(resolve('work/opencode-config-'));
  const previous = process.env.OPENCODE_CONFIG_DIR;
  process.env.OPENCODE_CONFIG_DIR = configDirectory;
  const f = await fixture('opencode');
  try {
    const absolutePlugin = join(configDirectory, 'absolute-plugin');
    for (const plugin of ['relative-plugin', 'absolute-plugin']) {
      await mkdir(join(configDirectory, plugin));
      await writeFile(join(configDirectory, plugin, 'package.json'), JSON.stringify({ type: 'module' }));
      await writeFile(
        join(configDirectory, plugin, 'tui.js'),
        `export default { id: ${JSON.stringify(`user.${plugin}`)}, setup() {} };`,
      );
    }
    await writeFile(
      join(configDirectory, 'cli.json'),
      `{ // the user's plugins\n "plugins": ["./relative-plugin", "-*", ${JSON.stringify(absolutePlugin)},] }`,
    );
    const {
      launches: [{ run }],
    } = await f.create();
    await until(() => f.state(run.id) === 'ready');
    const loaded = [...f.output(run.id).matchAll(/PLUGIN-LOADED:([^\r\n]+)/g)].map(match => match[1]);
    assert.deepEqual(loaded.slice(0, 2), ['./relative-plugin', absolutePlugin]);
    assert.equal(loaded.length, 3);
    assert.match(loaded[2], /opencode-reporter$/);
  } finally {
    await f.close();
    if (previous === undefined) delete process.env.OPENCODE_CONFIG_DIR;
    else process.env.OPENCODE_CONFIG_DIR = previous;
    await rm(configDirectory, { recursive: true, force: true });
  }
});
