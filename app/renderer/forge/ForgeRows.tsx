import { useState, type RefCallback } from 'react';
import { useLocalization } from '../../packages/localization/renderer';
import {
  type ForgeCapabilities,
  type IssueSummary,
  ListState,
  type ListedIssue,
  type PullRequestSummary,
} from '../../packages/forge/contract';
import {
  IssueIcon,
  Label,
  MoreOnForge,
  PullRequestChecksMark,
  PrerequisiteMark,
  SubIssueProgressBar,
  PullRequestIcon,
  RelativeTime,
} from '../../packages/forge/renderer';
import { type DetailItem, DetailItemKind } from '../../packages/forge/contract';
import { hasNoShortcutModifier } from '../../packages/shortcuts/contract';
import { VirtualRows, type VirtualRowsHost } from './VirtualRows';
import { requireClosest } from '../../packages/ui/required-element';
import { requireValue } from '../../packages/kit/require-value';

const rowTitleClass = 'forge-row-title',
  rowTitleSelector = `.${rowTitleClass}`;
const rowAttribute = {
  issue: 'data-issue',
  pullRequest: 'data-pull-request',
} as const;
export const findRowTitleIn = (scope: Element | null | undefined) =>
  scope?.querySelector<HTMLElement>(rowTitleSelector);
export const findRowTitleOf = (scope: Element | null | undefined, item: DetailItem) =>
  findRowTitleIn(scope?.querySelector(`[${rowAttribute[item.kind]}="${item.number}"]`));
export function findIssueRowOf(element: Element | null | undefined) {
  const row = element?.closest<HTMLElement>(`[${rowAttribute.issue}]`);
  return row ? { row, number: Number(row.dataset.issue) } : undefined;
}

export function findListRowOf(element: Element) {
  const row = element.closest(`[${rowAttribute.issue}], [${rowAttribute.pullRequest}]`);
  if (!row) return null;
  const issue = row.getAttribute(rowAttribute.issue);
  const item: DetailItem = issue
    ? { kind: DetailItemKind.issue, number: Number(issue) }
    : {
        kind: DetailItemKind.pullRequest,
        number: Number(row.getAttribute(rowAttribute.pullRequest)),
      };
  return { row, item };
}

const findKeyedRowTitle = (event: React.KeyboardEvent) => {
  const { target } = event;
  return target instanceof HTMLElement && target.matches(rowTitleSelector) && hasNoShortcutModifier(event)
    ? target
    : null;
};

export function moveOrOpenRow(event: React.KeyboardEvent<HTMLElement>) {
  const title = findKeyedRowTitle(event);
  if (!title) return;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    const titles = [...event.currentTarget.querySelectorAll<HTMLElement>(rowTitleSelector)];
    titles[titles.indexOf(title) + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
  } else if (event.key === ' ' || event.key === 'Enter') title.click();
  else return;
  event.preventDefault();
}

export function IssueTree({
  rowsHost,
  issues,
  listState,
  capabilities,
  forge,
  selected,
  open: openIssue,
  addLabel,
  renderAction,
}: {
  rowsHost: VirtualRowsHost;
  issues: ListedIssue[];
  listState: ListState;
  capabilities: ForgeCapabilities;
  forge: string;
  renderAction(issue: IssueSummary): React.ReactNode;
  selected: number | undefined;
  open(number: number): void;
  addLabel(name: string): void;
}) {
  const { t } = useLocalization();
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  const [showingClosed, setShowingClosed] = useState<ReadonlySet<number>>(new Set());
  const toggleNumber = (set: ReadonlySet<number>, number: number) => {
    const next = new Set(set);
    if (!next.delete(number)) next.add(number);
    return next;
  };
  const loaded = new Map(issues.map(issue => [issue.number, issue]));
  const loadedChildren = new Map<number, ListedIssue[]>();
  for (const issue of issues)
    if (issue.parent !== null) loadedChildren.set(issue.parent, [...(loadedChildren.get(issue.parent) ?? []), issue]);
  const top = capabilities.subIssues
    ? issues.filter(issue => issue.parent === null || !loaded.has(issue.parent))
    : issues;
  const collectChildrenOf = (parent: ListedIssue) => {
    const children = new Map<number, IssueSummary>(
      parent.subIssues.issues.map(child => [child.number, loaded.get(child.number) ?? child]),
    );
    for (const issue of loadedChildren.get(parent.number) ?? []) children.set(issue.number, issue);
    return [...children.values()].sort((a, b) => a.number - b.number);
  };

  const summarizeSubIssuesOf = (issue: IssueSummary) => {
    const loadedIssue = capabilities.subIssues ? loaded.get(issue.number) : undefined;
    const children = loadedIssue ? collectChildrenOf(loadedIssue) : [];
    const listed = children.filter(child => child.state === listState);
    const folded = listState === ListState.open ? children.filter(child => child.state === ListState.closed) : [];
    const withSubIssues = loadedIssue && (listed.length || folded.length) ? loadedIssue : null;
    const isExpanded = !!withSubIssues && expanded.has(issue.number);
    const showClosed = showingClosed.has(issue.number);
    const shown = showClosed ? [...listed, ...folded] : listed;
    const unlisted = withSubIssues
      ? Math.max(0, withSubIssues.subIssues.unlisted - (children.length - withSubIssues.subIssues.issues.length))
      : 0;
    return { withSubIssues, isExpanded, showClosed, shown, folded, unlisted };
  };
  const listShownNumbers = (issue: IssueSummary): number[] => {
    const { isExpanded, shown } = summarizeSubIssuesOf(issue);
    return [issue.number, ...(isExpanded ? shown.flatMap(listShownNumbers) : [])];
  };
  const renderRow = (issue: IssueSummary, measure?: RefCallback<HTMLLIElement>): React.ReactNode => {
    const { withSubIssues, isExpanded, showClosed, shown, folded, unlisted } = summarizeSubIssuesOf(issue);
    return (
      <li key={issue.number} ref={measure}>
        <IssueRow
          issue={issue}
          selected={issue.number === selected}
          open={() => openIssue(issue.number)}
          addLabel={addLabel}
          withPrerequisites={capabilities.prerequisites}
          renderAction={renderAction}
          progress={
            withSubIssues && (
              <button
                className={`forge-progress-toggle ${isExpanded ? 'on' : ''}`}
                aria-expanded={isExpanded}
                aria-label={t(isExpanded ? 'hideSubIssues' : 'showSubIssues')}
                data-hint={t(isExpanded ? 'hideSubIssues' : 'showSubIssues')}
                onClick={event => {
                  event.stopPropagation();
                  setExpanded(set => toggleNumber(set, issue.number));
                }}
              >
                <span className="forge-progress-caret">{isExpanded ? '▾' : '▸'}</span>
                <SubIssueProgressBar {...withSubIssues.subIssues} />
              </button>
            )
          }
        />
        {isExpanded && (
          <div className="forge-sub-issues" role="group" aria-label={t('subIssuesOf', { number: issue.number })}>
            <ul className="forge-rows">{shown.map(child => renderRow(child))}</ul>
            {!!folded.length && (
              <button className="forge-fold" onClick={() => setShowingClosed(set => toggleNumber(set, issue.number))}>
                {showClosed ? t('hideClosedSubIssues') : t('closedSubIssues', { count: folded.length })}
              </button>
            )}
            {withSubIssues && !!unlisted && (
              <MoreOnForge
                message="moreSubIssues"
                count={unlisted}
                forge={forge}
                url={withSubIssues.url}
                className="forge-fold"
              />
            )}
          </div>
        )}
      </li>
    );
  };
  const expandOrMoveRow = (event: React.KeyboardEvent) => {
    const title = findKeyedRowTitle(event);
    if (!title || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    event.preventDefault();
    const item = requireClosest(title, 'li');
    const { number } = requireValue(findIssueRowOf(title), 'the issue row');
    const parent = !!item.querySelector(':scope > .forge-row .forge-progress-toggle');
    const isExpanded = parent && expanded.has(number);
    if (event.key === 'ArrowLeft') {
      if (isExpanded) findRowTitleIn(item.querySelector(':scope > .forge-sub-issues .forge-row'))?.focus();
      else if (parent) setExpanded(set => toggleNumber(set, number));
    } else if (isExpanded) setExpanded(set => toggleNumber(set, number));
    else
      findRowTitleIn(
        requireValue(item.parentElement, 'the issue list').closest('li')?.querySelector(':scope > .forge-row'),
      )?.focus();
  };
  return (
    <VirtualRows
      host={rowsHost}
      keys={top.map(issue => issue.number)}
      renderRow={(index, measure) => renderRow(top[index], measure)}
      listShownNumbers={index => listShownNumbers(top[index])}
      className="forge-rows"
      aria-label={t('issuesTab')}
      onKeyDown={expandOrMoveRow}
    />
  );
}

function IssueRow({
  issue,
  selected,
  open,
  addLabel,
  withPrerequisites,
  progress,
  renderAction,
}: {
  issue: IssueSummary;
  selected: boolean;
  open(): void;
  addLabel(name: string): void;
  withPrerequisites: boolean;
  progress: React.ReactNode;
  renderAction(issue: IssueSummary): React.ReactNode;
}) {
  return (
    <div
      className={`forge-row ${selected ? 'selected' : ''}`}
      {...{ [rowAttribute.issue]: issue.number }}
      onClick={open}
    >
      <IssueIcon issue={issue} />
      <div className="forge-row-main">
        <button className={rowTitleClass} aria-current={selected || undefined}>
          {issue.title}
        </button>
        <div className="forge-row-meta">
          <span className="forge-row-number">#{issue.number}</span>
          <RelativeTime iso={issue.createdAt} />
          {progress}
          {withPrerequisites && !!(issue.openPrerequisites.length || issue.unlistedOpenPrerequisites) && (
            <PrerequisiteMark
              prerequisites={issue.openPrerequisites.map(prerequisite => ({
                reference: `${prerequisite.path ?? ''}#${prerequisite.number}`,
                title: prerequisite.title,
              }))}
              unlisted={issue.unlistedOpenPrerequisites}
            />
          )}
          {issue.labels.map(label => (
            <Label key={label.name} label={label} onClick={() => addLabel(label.name)} />
          ))}
        </div>
      </div>
      {issue.state === ListState.open && <div className="forge-row-action">{renderAction(issue)}</div>}
    </div>
  );
}

export function PullRequestRow({
  pullRequest,
  selected,
  open,
  addLabel,
}: {
  pullRequest: PullRequestSummary;
  selected: boolean;
  open(): void;
  addLabel(name: string): void;
}) {
  return (
    <div
      className={`forge-row ${selected ? 'selected' : ''}`}
      {...{ [rowAttribute.pullRequest]: pullRequest.number }}
      onClick={open}
    >
      <PullRequestIcon state={pullRequest.state} />
      <div className="forge-row-main">
        <button className={rowTitleClass} aria-current={selected || undefined}>
          {pullRequest.title}
        </button>
        <div className="forge-row-meta">
          <span className="forge-row-number">#{pullRequest.number}</span>
          <RelativeTime iso={pullRequest.createdAt} />
          {pullRequest.author && <span className="forge-author">{pullRequest.author}</span>}
          <PullRequestChecksMark state={pullRequest.state} checks={pullRequest.checks} />
          {pullRequest.labels.map(label => (
            <Label key={label.name} label={label} onClick={() => addLabel(label.name)} />
          ))}
        </div>
      </div>
    </div>
  );
}
