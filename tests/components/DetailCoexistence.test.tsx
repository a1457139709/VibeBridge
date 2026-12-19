import assert from 'node:assert/strict';
import test, { afterEach, before } from 'node:test';
import { cleanup, waitFor, within } from '@testing-library/react';
import { t } from './support/localization';
import { stubLayoutApis } from './support/no-layout';
import { testForgeCapabilities } from './support/forge';
import { selectElement } from './support/elements';
import { summary, detail, renderWorkbench, pane, row } from './support/issue-detail';
import { detailHeading, forgeSidebar } from './support/sidebar-queries';

afterEach(cleanup);
before(stubLayoutApis);

test('an overlaying detail leaves the layout area as it was, and a squeezing one narrows it until it closes', async () => {
  for (const detailCoexistence of ['overlay', 'squeeze'] as const) {
    const { user, request } = renderWorkbench([summary(7)], testForgeCapabilities, { detailCoexistence });
    const layoutArea = () => {
      const body = selectElement('.app-body');
      return [
        body.className,
        ...['--navigation-width', '--forge-sidebar-width'].map(name => body.style.getPropertyValue(name)),
      ];
    };
    const issue = await row('Issue 7');
    const before = layoutArea();
    await user.click(issue);
    (await request(1)).answer({ ok: true, value: detail(7) });
    await detailHeading(pane(), 'Issue 7', 7);
    if (detailCoexistence === 'overlay')
      assert.deepEqual(layoutArea(), before, 'overlay changes nothing the layout area lays out by');
    else assert.ok(layoutArea()[0].includes('forge-detail-squeeze'), 'squeeze narrows the layout area');
    await user.click(within(pane()).getByRole('button', { name: t('closeDetail') }));
    await waitFor(() => assert.deepEqual(layoutArea(), before, 'closing the detail restores the layout area'));
    cleanup();
  }
});

test('leaving the lists closes a squeezing detail, and the lists come back without it', async () => {
  const { user, request } = renderWorkbench([summary(7)], testForgeCapabilities, { detailCoexistence: 'squeeze' });
  const squeezed = () => selectElement('.app-body').className.includes('forge-detail-squeeze');
  await user.click(await row('Issue 7'));
  (await request(1)).answer({ ok: true, value: detail(7) });
  await detailHeading(pane(), 'Issue 7', 7);
  assert.ok(squeezed(), 'the open detail narrows the layout area');
  await user.click(within(forgeSidebar()).getByRole('button', { name: t('changeBinding') }));
  await waitFor(() => assert.ok(!squeezed(), 'the change-binding page shows no detail'));
  await user.click(within(forgeSidebar()).getByRole('button', { name: t('bindingBack') }));
  await row('Issue 7');
  assert.equal(within(forgeSidebar()).queryByRole('region', { name: t('issueDetail') }), null);
  assert.ok(!squeezed(), 'the lists come back without the detail');
});
