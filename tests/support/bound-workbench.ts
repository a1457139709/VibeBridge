import assert from 'node:assert/strict';
import type { ForgeResult, IssueDetail, ListFilter, PullRequestDetail } from '../../app/shared/forge/forge';
import {
  isIssueDetail,
  type DetailItem,
  type DetailResult,
  type ForgeLists,
  type ForgeListView,
} from '../../app/shared/forge/sidebar-data';
import type { Workbench, WorkbenchDependencies } from '../../app/main/workbench';
import { interactiveWorkbench } from './interactive-workbench';
import { createFakeForges, type FakeForgeContent } from './fake-forge';
import { createFakeTerminals } from './fake-terminal';

export const forgeAccount = { account: 'octo', repositories: ['octo/tools'] };
export const openNoFilter: ListFilter = { search: '', state: 'open', labels: [] };
export const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString();

export async function bindListed(workbench: Workbench, projectId: string, path: string) {
  const project = workbench.buildSnapshot().projects.find(item => item.id === projectId);
  assert.ok(project);
  const choices = await workbench.fetchRepositoryChoices(projectId, project.directory);
  const repository = choices.ok && choices.value.repositories.find(item => item.path === path);
  if (!repository) throw new Error(`The forge does not list ${path}`);
  return workbench.bindRepository(projectId, repository);
}

export async function boundWorkbench(scope: string, dependencies: Partial<WorkbenchDependencies> = {}) {
  const f = await interactiveWorkbench(scope, dependencies);
  const { project } = await f.create('Bound');
  await bindListed(f.workbench, project.id, 'octo/tools');
  return { ...f, projectId: project.id };
}

export async function boundToFakeForge(scope: string, content: FakeForgeContent = {}) {
  const { forge, forges } = createFakeForges(content);
  const f = await boundWorkbench(scope, { forges, createTerminal: createFakeTerminals().createTerminal });
  return { ...f, forge };
}

export async function shownLists(workbench: Workbench, projectId: string, declare: () => Promise<void>) {
  let shown: ForgeLists | undefined;
  const stop = workbench.subscribe(event => {
    if (event.kind === 'forgeLists' && event.projectId === projectId) shown = event.lists;
  });
  try {
    await declare();
  } finally {
    stop();
  }
  if (!shown || shown.loading) throw new Error('The lists did not settle');
  return shown;
}

export const showList = (
  workbench: Workbench,
  projectId: string,
  { tab = 'issues', filter = openNoFilter }: Partial<ForgeListView> = {},
) => shownLists(workbench, projectId, () => workbench.repositories.sidebar.showList(projectId, { tab, filter }));

export const refreshList = (workbench: Workbench, projectId: string) =>
  shownLists(workbench, projectId, async () => {
    await workbench.refreshForgeList(projectId);
    await workbench.correctBindingPath(projectId);
  });

export async function shownDetail(
  workbench: Workbench,
  projectId: string,
  {
    item,
    declare = () => workbench.repositories.sidebar.showDetail(projectId, item),
  }: { item: DetailItem; declare?: (() => Promise<void>) | undefined },
): Promise<DetailResult> {
  let shown: DetailResult | null = null;
  const stop = workbench.subscribe(event => {
    if (event.kind === 'forgeDetail' && event.projectId === projectId)
      shown =
        event.detail.item.kind === item.kind && event.detail.item.number === item.number ? event.detail.result : null;
  });
  try {
    await declare();
  } finally {
    stop();
  }
  if (!shown) throw new Error('The detail did not settle');
  return shown;
}
export async function issueDetail(
  workbench: Workbench,
  projectId: string,
  number: number,
): Promise<ForgeResult<IssueDetail>> {
  const item: DetailItem = { kind: 'issue', number };
  const result = await shownDetail(workbench, projectId, { item });
  if (!result.ok) return result;
  if (!isIssueDetail(result.value)) throw new Error(`The detail shows pull request ${number}`);
  return { ok: true, value: result.value };
}
export async function pullRequestDetail(
  workbench: Workbench,
  projectId: string,
  number: number,
): Promise<ForgeResult<PullRequestDetail>> {
  const item: DetailItem = { kind: 'pullRequest', number };
  const result = await shownDetail(workbench, projectId, { item });
  if (!result.ok) return result;
  if (isIssueDetail(result.value)) throw new Error(`The detail shows issue ${number}`);
  return { ok: true, value: result.value };
}
