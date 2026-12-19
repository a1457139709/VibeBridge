import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLaunchArguments, PanelType } from '../contract';

test('a launch without an initial instruction keeps the configured arguments', () => {
  assert.deepEqual(buildLaunchArguments(PanelType.opencode, ['--model', 'fast'], undefined), ['--model', 'fast']);
});

test('an initial instruction goes last for a type that takes it as a positional argument', () => {
  assert.deepEqual(buildLaunchArguments(PanelType.claude, ['--verbose'], 'Fix the build'), [
    '--verbose',
    'Fix the build',
  ]);
});

test('an initial instruction goes before the options end behind the option its type declares', () => {
  assert.deepEqual(buildLaunchArguments(PanelType.opencode, ['--model', 'fast', '--', 'extra'], 'Fix the build'), [
    '--model',
    'fast',
    '--prompt',
    'Fix the build',
    '--',
    'extra',
  ]);
});
