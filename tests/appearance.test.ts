import test from 'node:test';
import assert from 'node:assert/strict';
import { fromPartial } from '@total-typescript/shoehorn';
import { createAppearanceApplier, type ColorSchemeQuery, type ThemedTerminal } from '../app/renderer/appearance';

function createColorScheme(dark: boolean) {
  const listeners: (() => void)[] = [];
  const query: { matches: boolean } & ColorSchemeQuery & { switchTo(dark: boolean): void } = {
    matches: dark,
    addEventListener(_type, listener) {
      listeners.push(listener);
    },
    switchTo(next) {
      query.matches = next;
      for (const listener of listeners) listener();
    },
  };
  return query;
}
const createPage = () => fromPartial<HTMLElement>({ dataset: {} });
const createTerminal = (): ThemedTerminal => ({ options: {} });
const backgroundOf = (terminal: ThemedTerminal) => terminal.options.theme?.background;

test('a dark colour scheme themes the page and every terminal dark', () => {
  const page = createPage();
  const appearance = createAppearanceApplier({ root: page, colorScheme: createColorScheme(true) });
  const terminals = [createTerminal(), createTerminal()];
  for (const terminal of terminals) appearance.addTerminal(terminal);
  assert.equal(page.dataset.theme, 'dark');
  assert.deepEqual(terminals.map(backgroundOf), ['#1e1e1e', '#1e1e1e']);
});

test('a light colour scheme themes the page and every terminal light', () => {
  const page = createPage();
  const appearance = createAppearanceApplier({ root: page, colorScheme: createColorScheme(false) });
  const terminal = createTerminal();
  appearance.addTerminal(terminal);
  assert.equal(page.dataset.theme, 'light');
  assert.equal(backgroundOf(terminal), '#ffffff');
});

test('when the colour scheme changes, the page and every open terminal take the new theme at once', () => {
  const page = createPage();
  const colorScheme = createColorScheme(false);
  const appearance = createAppearanceApplier({ root: page, colorScheme });
  const terminals = [createTerminal(), createTerminal()];
  for (const terminal of terminals) appearance.addTerminal(terminal);
  colorScheme.switchTo(true);
  assert.equal(page.dataset.theme, 'dark');
  assert.deepEqual(terminals.map(backgroundOf), ['#1e1e1e', '#1e1e1e']);
});

test('a terminal created after a colour scheme change starts with the new theme', () => {
  const colorScheme = createColorScheme(true);
  const appearance = createAppearanceApplier({ root: createPage(), colorScheme });
  colorScheme.switchTo(false);
  const terminal = createTerminal();
  appearance.addTerminal(terminal);
  assert.equal(backgroundOf(terminal), '#ffffff');
});

test('a removed terminal keeps its theme when the colour scheme changes', () => {
  const colorScheme = createColorScheme(true);
  const appearance = createAppearanceApplier({ root: createPage(), colorScheme });
  const terminal = createTerminal();
  appearance.addTerminal(terminal);
  appearance.removeTerminal(terminal);
  colorScheme.switchTo(false);
  assert.equal(backgroundOf(terminal), '#1e1e1e');
});
