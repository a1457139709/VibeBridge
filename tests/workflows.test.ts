import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCommandInstruction, workflows } from '../app/shared/settings/workflows';

const issue = { url: 'https://github.com/acme/app/issues/7', number: 7, title: 'Fix the {url} parser' };
function command(id: string) {
  const found = workflows[0].commands.find(command => command.id === id);
  assert.ok(found, `the workflow has command ${id}`);
  return found;
}

test('a command is written in the skill call syntax of each Agent type', () => {
  assert.equal(
    buildCommandInstruction('claude', command('to-spec'), issue),
    '/to-spec https://github.com/acme/app/issues/7',
  );
  assert.equal(
    buildCommandInstruction('codex', command('to-spec'), issue),
    '$to-spec https://github.com/acme/app/issues/7',
  );
  assert.equal(
    buildCommandInstruction('pi', command('triage'), issue),
    '/skill:triage look at https://github.com/acme/app/issues/7',
  );
  assert.equal(
    buildCommandInstruction('opencode', command('to-spec'), issue),
    '@to-spec https://github.com/acme/app/issues/7',
  );
});

test('an argument template fills only url, number and title, and leaves other braces as written', () => {
  const template = { id: 'custom', skill: 'custom', args: '{number} {title} {body} {url}' };
  assert.equal(
    buildCommandInstruction('claude', template, issue),
    '/custom 7 Fix the {url} parser {body} https://github.com/acme/app/issues/7',
  );
});
