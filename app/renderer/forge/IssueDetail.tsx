import type { MouseEvent, ReactNode } from 'react';
import { useLocalization } from '../../packages/localization/renderer';
import {
  type IssueDetail,
  type IssueReference,
  type RepositoryReference,
  ListState,
} from '../../packages/forge/contract';
import type { ProjectView } from '../../snapshot';
import type { DispatchRecordView } from '../../packages/dispatch/contract';
import { IssueActions, type Actions } from './DirectActions';
import { DispatchRecords, type DispatchRecordsHost } from '../../packages/dispatch/renderer';
import { IssueComments } from './IssueComments';
import { SubIssueList, type RelatedDispatch } from './SubIssueList';
import { OtherRelations } from './OtherRelations';
import {
  IssueIcon,
  toIssueDisplayState,
  issueStates,
  Label,
  findLinkedItem,
  Post,
  RelativeTime,
} from '../../packages/forge/renderer';
import type { DetailItem } from '../../packages/forge/contract';

interface DocumentProps {
  project: ProjectView & { repository: RepositoryReference };
  issue: IssueDetail;
  open(item: DetailItem): void;
  openLinkInSidebar(event: MouseEvent): void;
  actions: Actions;
  dispatch: IssueDispatch;
}

export interface IssueDispatch {
  button: ReactNode;
  records: DispatchRecordView[];
  host: DispatchRecordsHost;
  related: RelatedDispatch;
}

export function IssueDocument({ project, issue, open, openLinkInSidebar, actions, dispatch }: DocumentProps) {
  const { t } = useLocalization();
  const { capabilities } = project;
  const openReference = (reference: IssueReference) => {
    const item = findLinkedItem(reference.url, issue.links);
    if (item) open(item);
    else window.open(reference.url, '_blank');
  };
  const ownSubIssues = capabilities.subIssues && !!issue.subIssues.length;
  const parent = capabilities.subIssues && !ownSubIssues && issue.parent?.subIssues.length ? issue.parent : null;
  return (
    <div className="forge-doc" onClick={openLinkInSidebar}>
      <h2>
        {issue.title} <span className="forge-row-number">#{issue.number}</span>
      </h2>
      <div className="forge-doc-head">
        <StatePill issue={issue} />
        {issue.labels.map(label => (
          <Label key={label.name} label={label} />
        ))}
        <span className="forge-spacer" />
        {issue.state === ListState.open && dispatch.button}
      </div>
      <div className="forge-doc-meta">
        <b>{issue.author ?? t('deletedAccount')}</b> {t('issueOpened')} <RelativeTime iso={issue.createdAt} />
        {' · '}
        {issue.commentCount === 1 ? t('oneComment') : t('commentCount', { count: issue.commentCount })}
        {!!issue.assignees.length && (
          <>
            {' · '}
            {t('assigneeList', { names: issue.assignees.join(', ') })}
          </>
        )}
      </div>
      {!!dispatch.records.length && (
        <DispatchRecords key={issue.number} records={dispatch.records} host={dispatch.host} />
      )}
      {ownSubIssues && (
        <SubIssueList
          key={`${issue.number} ${issue.state}`}
          owner={issue}
          subIssues={issue.subIssues}
          progress={issue.subIssueProgress}
          list={{ kind: 'subIssues' }}
          withPrerequisites={capabilities.prerequisites}
          forge={project.forge.name}
          dispatch={dispatch.related}
          open={openReference}
        />
      )}
      {parent && (
        <SubIssueList
          key={`${issue.number} siblings`}
          owner={parent}
          subIssues={parent.subIssues}
          progress={parent.progress}
          list={{ kind: 'siblings', current: issue.number }}
          withPrerequisites={capabilities.prerequisites}
          forge={project.forge.name}
          dispatch={dispatch.related}
          open={openReference}
        />
      )}
      <OtherRelations
        issue={issue}
        siblings={parent?.subIssues ?? null}
        withPrerequisites={capabilities.prerequisites}
        forge={project.forge.name}
        open={open}
      />
      <div className="forge-doc-main">
        <Post
          author={issue.author}
          createdAt={issue.createdAt}
          html={issue.body}
          item={{ url: issue.url, forge: project.forge.name }}
        />
        <IssueComments key={issue.number} issue={issue} forge={project.forge.name} />
        <IssueActions issue={issue} actions={actions} />
      </div>
    </div>
  );
}

function StatePill({ issue }: { issue: IssueDetail }) {
  const { t } = useLocalization();
  const { tone, short } = issueStates[toIssueDisplayState(issue)];
  return (
    <span className={`forge-pill forge-bg-${tone}`}>
      <IssueIcon issue={issue} decorative />
      {t(short)}
    </span>
  );
}
