import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { t } from './support/localization';
import { buildDefaultShortcuts, formatShortcut } from '../../shortcuts/contract';
import { dispatchableTypes, DispatchMethod, PanelType } from '../../panel-types/contract';
import { requireValue } from '../../kit/require-value';
import { stubSidebarApis, summary } from './support/forge-lists';
import {
  command,
  cursor,
  dispatchButton,
  hoursAgo,
  issueButton,
  listed,
  menu,
  newPanelItemParts,
  newPanelName,
  panelOf,
  panelItemParts,
  record,
  residentTitle,
  row,
  panelsMenu,
  trayTitle,
  commandNamed,
} from './support/dispatch';
import { descriptionParts, selectElement, shownTextParts } from './support/elements';
import { forgeSidebar, queryIssueDetail } from './support/sidebar-queries';
import { nameIncluding } from './support/accessible-names';
import { RunState } from '../../terminal/contract';

afterEach(cleanup);
before(stubSidebarApis);

const implement = 'implement',
  toSpec = 'to-spec',
  grillMe = 'grill-me',
  fresh = 'Fresh',
  shellTitle = 'red@Mac: ~/alpha';
const preview = () => selectElement('.dispatch-preview', panelsMenu(implement));
const anyImplement = commandNamed(implement);
const submitImplement = commandNamed(implement, [DispatchMethod.submit]);

test('Dispatch opens the commands of the enabled workflow, each marked Submit or Fill, without a workflow name', async () => {
  const f = await listed(undefined, snapshot => {
    snapshot.settings.workflows.matt.commands[toSpec] = { method: DispatchMethod.fill };
  });
  assert.equal(within(row(8)).queryByRole('button', { name: t('dispatch') }), null, 'a closed issue is not dispatched');
  await f.user.click(dispatchButton(9));
  const commands = within(menu()).getAllByRole('menuitem').map(shownTextParts);
  assert.deepEqual(commands.slice(0, 3), [
    command('grill-with-docs', DispatchMethod.submit),
    command(toSpec, DispatchMethod.fill),
    command('to-tickets', DispatchMethod.submit),
  ]);
  assert.equal(commands.length, 12);
  assert.deepEqual(within(menu()).queryAllByRole('heading'), [], 'a single workflow is not headed');
});

test('with every workflow off the menu only says where to turn one on', async () => {
  const f = await listed(undefined, snapshot => {
    snapshot.settings.workflows.matt.enabled = false;
  });
  await f.user.click(dispatchButton(9));
  assert.deepEqual(within(menu()).queryAllByRole('menuitem'), []);
  assert.deepEqual(descriptionParts(menu()), [t('noEnabledWorkflows')]);
});

test("a command opens its targets: new panels of each dispatchable type, then the project's dispatchable panels with a run", async () => {
  const f = await listed(undefined, snapshot => {
    snapshot.projects[0].ephemeralPanels.push({
      id: 'shell',
      type: PanelType.terminal,
      run: { id: 'shell-run', panelId: 'shell', projectId: 'alpha', state: RunState.running, title: shellTitle },
    });
  });
  await f.user.click(dispatchButton(9));
  await f.user.hover(within(menu()).getByRole('menuitem', submitImplement));
  const panelItems = within(panelsMenu(implement)).getAllByRole('menuitem');
  assert.deepEqual(panelItems.map(shownTextParts), [
    ...dispatchableTypes.map(type => newPanelItemParts(type)),
    panelItemParts({ panelType: PanelType.codex, status: 'ready', title: residentTitle, resident: true }),
    panelItemParts({ panelType: PanelType.claude, status: 'busy', title: trayTitle, resident: false }),
  ]);
  await f.user.hover(panelItems[dispatchableTypes.length + 1]);
  assert.equal(
    selectElement('code', preview()).textContent,
    '/implement …#9',
    'the preview shows the text the pointed target would receive',
  );
});

test("submitting to a panel dispatches the issue, returns focus to Dispatch and reloads that issue's row by number", async () => {
  const f = await listed();
  const rowsAsked: number[][] = [];
  f.forge.issuesByNumber = (_, numbers) => {
    rowsAsked.push(numbers);
    return new Promise(() => {});
  };
  await f.user.click(dispatchButton(9));
  await f.user.hover(within(menu()).getByRole('menuitem', submitImplement));
  await f.user.click(within(panelsMenu(implement)).getByRole('menuitem', { name: nameIncluding(trayTitle) }));
  await waitFor(() =>
    assert.deepEqual(f.dispatches, [
      [
        'alpha',
        {
          issue: { number: 9, title: summary(9).title },
          workflowId: 'matt',
          commandId: implement,
          dispatchPanel: { kind: 'existing', panelId: 'tray' },
          invertMethod: false,
        },
      ],
    ]),
  );
  assert.equal(screen.queryByRole('menu'), null);
  await waitFor(() => assert.equal(document.activeElement, dispatchButton(9)));
  await waitFor(() => assert.deepEqual(rowsAsked, [[9]]));
});

test('submitting to a new panel dispatches to its Agent type and returns focus to Dispatch', async () => {
  const f = await listed();
  await f.user.click(dispatchButton(9));
  await f.user.hover(within(menu()).getByRole('menuitem', submitImplement));
  const panelItem = within(panelsMenu(implement)).getByRole('menuitem', {
    name: nameIncluding(newPanelName(PanelType.codex)),
  });
  await f.user.hover(panelItem);
  assert.equal(
    selectElement('code', preview()).textContent,
    '$implement …#9',
    "the preview shows the text in the new panel's Agent type",
  );
  await f.user.click(panelItem);
  await waitFor(() =>
    assert.deepEqual(f.dispatches, [
      [
        'alpha',
        {
          issue: { number: 9, title: summary(9).title },
          workflowId: 'matt',
          commandId: implement,
          dispatchPanel: { kind: 'new', panelType: 'codex' },
          invertMethod: false,
        },
      ],
    ]),
  );
  await waitFor(() => assert.equal(document.activeElement, dispatchButton(9)));
});

test('an issue row shows a latest dispatch whose session no panel is on as grey text that locates nothing', async () => {
  const latest = record(9, null, { skill: grillMe, dispatchedAt: hoursAgo(72) });
  await listed(undefined, snapshot => {
    snapshot.projects[0].dispatches = [
      record(9, { projectId: 'beta', panelId: 'beta-panel' }, { skill: toSpec }),
      latest,
    ];
  });
  assert.equal(within(row(9)).queryByRole('button', { name: latest.skill }), null);
  const skill = requireValue(row(9).querySelector('.dispatch-skill'), 'the skill of #9');
  assert.equal(skill.textContent, grillMe);
  assert.equal(
    skill.getAttribute('data-hint'),
    t('dispatchSkillGone', { skill: grillMe, age: t('daysAgo', { count: 3 }) }),
  );
});

const last = (itemParts: string[]) => [...itemParts, t('lastDispatchPanel')];

test('in the menu ↑/↓ move without wrapping, ← or Space enters the targets, → goes back, Space dispatches, and Enter does nothing', async () => {
  const f = await listed();
  await f.user.click(dispatchButton(9));
  assert.equal(document.activeElement, menu(), 'keys go to the menu, not the terminal');
  assert.deepEqual(cursor(), command('grill-with-docs', DispatchMethod.submit));
  await f.user.keyboard('{ArrowUp}{ArrowDown}{ArrowDown}');
  assert.deepEqual(cursor(), command('to-tickets', DispatchMethod.submit));
  await f.user.keyboard('{ArrowDown}{ArrowLeft}');
  assert.ok(panelsMenu(implement));
  assert.deepEqual(cursor(), newPanelItemParts(PanelType.claude));
  await f.user.keyboard('{ArrowDown}{ArrowRight}');
  assert.equal(screen.queryByRole('menu', { name: t('dispatchPanels', { command: implement }) }), null);
  assert.deepEqual(cursor(), command(implement, DispatchMethod.submit));
  await f.user.keyboard(` ${'{ArrowDown}'.repeat(dispatchableTypes.length + 1)}`);
  assert.deepEqual(
    cursor(),
    panelItemParts({ panelType: PanelType.claude, status: 'busy', title: trayTitle, resident: false }),
  );
  await f.user.keyboard('{Enter}');
  assert.ok(menu(), 'Enter neither dispatches nor closes the menu');
  assert.deepEqual(f.dispatches, []);
  await f.user.keyboard(' ');
  await waitFor(() =>
    assert.deepEqual(
      f.dispatches.map(([, request]) => [request.commandId, request.dispatchPanel, request.invertMethod]),
      [[implement, { kind: 'existing', panelId: 'tray' }, false]],
    ),
  );
  assert.equal(screen.queryByRole('menu'), null);
});

test('a target that slides under a still pointer leaves the cursor where it is; moving the pointer onto it moves the cursor', async () => {
  const f = await listed();
  await f.user.click(dispatchButton(9));
  await f.user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowLeft}');
  assert.deepEqual(cursor(), newPanelItemParts(PanelType.claude));
  const neighbour = within(panelsMenu(implement)).getAllByRole('menuitem')[1];
  fireEvent.mouseOver(neighbour);
  assert.deepEqual(cursor(), newPanelItemParts(PanelType.claude));
  await f.user.hover(neighbour);
  assert.deepEqual(cursor(), newPanelItemParts(dispatchableTypes[1]));
});

test('Esc closes the whole menu from its targets and returns focus to Dispatch', async () => {
  const f = await listed();
  await f.user.click(dispatchButton(9));
  await f.user.keyboard('{ArrowLeft}');
  assert.ok(panelsMenu('grill-with-docs'));
  await f.user.keyboard('{Escape}');
  assert.equal(screen.queryByRole('menu'), null);
  assert.equal(document.activeElement, dispatchButton(9));
});

test('pressing outside the menu closes it, while pressing inside keeps it open', async () => {
  const f = await listed();
  await f.user.click(dispatchButton(9));
  await f.user.click(within(menu()).getByRole('menuitem', anyImplement));
  assert.ok(panelsMenu(implement), 'the press inside opened the targets');
  await f.user.click(issueButton(8));
  assert.equal(screen.queryByRole('menu'), null);
});

test('holding ⌥ shows the inverted dispatch methods, and ⌥+Space or ⌥+click inverts this dispatch only', async () => {
  const f = await listed();
  await f.user.click(dispatchButton(9));
  await f.user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowLeft}{Alt>}');
  assert.deepEqual(cursor(), newPanelItemParts(PanelType.claude));
  assert.deepEqual(
    shownTextParts(within(menu()).getByRole('menuitem', anyImplement)),
    command(implement, DispatchMethod.fill),
  );
  assert.equal(
    selectElement('span', preview()).textContent,
    `${t('methodFill')} ${t('dispatchInverted')}`,
    'the preview says the dispatch method is inverted',
  );
  await f.user.keyboard(' {/Alt}');
  await waitFor(() =>
    assert.deepEqual(
      f.dispatches.map(([, request]) => [request.dispatchPanel, request.invertMethod]),
      [[{ kind: 'new', panelType: 'claude' }, true]],
    ),
  );
  await f.user.click(dispatchButton(9));
  await f.user.hover(within(menu()).getByRole('menuitem', anyImplement));
  assert.deepEqual(
    shownTextParts(within(menu()).getByRole('menuitem', anyImplement)),
    command(implement, DispatchMethod.submit),
    'releasing ⌥ shows the dispatch methods as set',
  );
  await f.user.keyboard('{Alt>}');
  await f.user.click(within(panelsMenu(implement)).getByRole('menuitem', { name: nameIncluding(trayTitle) }));
  await f.user.keyboard('{/Alt}');
  await waitFor(() =>
    assert.deepEqual(
      f.dispatches.map(([, request]) => request.invertMethod),
      [true, true],
    ),
  );
  await f.user.click(dispatchButton(9));
  await f.user.hover(within(menu()).getByRole('menuitem', anyImplement));
  await f.user.click(within(panelsMenu(implement)).getByRole('menuitem', { name: nameIncluding(trayTitle) }));
  await waitFor(() =>
    assert.deepEqual(
      f.dispatches.map(([, request]) => request.invertMethod),
      [true, true, false],
    ),
  );
});

test('the targets mark the one a command last went to and start the cursor there, without dispatching', async () => {
  const f = await listed();
  await f.user.click(dispatchButton(9));
  await f.user.hover(within(menu()).getByRole('menuitem', anyImplement));
  await f.user.click(within(panelsMenu(implement)).getByRole('menuitem', { name: nameIncluding(trayTitle) }));
  await waitFor(() => assert.equal(f.dispatches.length, 1));
  await f.user.click(dispatchButton(9));
  await f.user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowLeft}');
  const panelItems = within(panelsMenu(implement)).getAllByRole('menuitem').map(shownTextParts);
  assert.deepEqual(
    panelItems.filter(itemParts => itemParts.at(-1) === t('lastDispatchPanel')),
    [last(panelItemParts({ panelType: PanelType.claude, status: 'busy', title: trayTitle, resident: false }))],
  );
  assert.deepEqual(
    cursor(),
    last(panelItemParts({ panelType: PanelType.claude, status: 'busy', title: trayTitle, resident: false })),
  );
  assert.equal(f.dispatches.length, 1, 'the last target is not dispatched to by itself');
  await f.user.keyboard('{ArrowRight}{ArrowUp}{ArrowLeft}');
  assert.equal(
    panelsMenu('to-tickets').querySelector('.dispatch-last'),
    null,
    'another command has no last target yet',
  );
  assert.deepEqual(cursor(), newPanelItemParts(PanelType.claude));
});
