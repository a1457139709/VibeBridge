import { useState } from 'react';
import { useLocalization } from '../common/Localization';
import type { ReportNotice } from '../common/Notices';
import { RelativeTime, formatRelativeTime } from '../common/RelativeTime';
import { panelTypeIcons } from '../common/panel-type-icons';
import { panelTypeDefinitions } from '#packages/panel-types/index';
import { formatShortcut } from '#packages/settings/shortcuts';
import type { DispatchRecordView } from '#packages/dispatch/domain';
import { toErrorMessage } from '#shared/caught-error';
import './dispatch.css';

export interface DispatchRecordsHost {
  locatePanel(projectId: string, panelId: string): void;
  locateShortcut: string;
  report: ReportNotice;
}

function DispatchSkill({ record, host }: { record: DispatchRecordView; host: DispatchRecordsHost }) {
  const localization = useLocalization();
  const { t } = localization;
  const { skill, location } = record;
  const age = formatRelativeTime(record.dispatchedAt, localization);
  if (!location)
    return (
      <span className="dispatch-skill gone" data-hint={t('dispatchSkillGone', { skill, age })}>
        {skill}
      </span>
    );
  return (
    <button
      className="dispatch-skill"
      data-hint={t('dispatchSkillLocatable', {
        skill,
        age,
        shortcut: formatShortcut(host.locateShortcut),
      })}
      onClick={event => {
        event.stopPropagation();
        host.locatePanel(location.projectId, location.panelId);
      }}
    >
      {skill}
    </button>
  );
}

export const findLatestLocatableRecord = (records: DispatchRecordView[]) => records.findLast(record => record.location);

export function LatestDispatchSkill({ records, host }: { records: DispatchRecordView[]; host: DispatchRecordsHost }) {
  const latestRecord = records.at(-1);
  return latestRecord ? <DispatchSkill record={latestRecord} host={host} /> : null;
}

const shownSessionIdLength = 8;

function CopySessionIdButton({ id, report }: { id: string; report: ReportNotice }) {
  const { t } = useLocalization();
  return (
    <button
      className="dispatch-session-id"
      aria-label={t('copySessionId', { id })}
      data-hint={id}
      onClick={() =>
        void navigator.clipboard.writeText(id).then(
          () => report(t('sessionIdCopied'), 'success'),
          error => report(toErrorMessage(error)),
        )
      }
    >
      {id.slice(0, shownSessionIdLength)}
    </button>
  );
}

export function DispatchRecords({ records, host }: { records: DispatchRecordView[]; host: DispatchRecordsHost }) {
  const { t } = useLocalization();
  const [open, setOpen] = useState(false);
  const heading = t('dispatchRecords', { count: records.length });
  const shownRecords = open ? records.toReversed() : records.slice(-1);
  return (
    <section className="forge-box dispatch-records" aria-label={heading}>
      <header>
        <button className="dispatch-records-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span aria-hidden>{open ? '▾' : '▸'}</span> {heading}
        </button>
      </header>
      <ul>
        {shownRecords.map(record => (
          <li key={`${record.dispatchedAt} ${record.sessionId}`} className="dispatch-record">
            <span className="dispatch-record-when">
              <RelativeTime iso={record.dispatchedAt} />
            </span>
            <span
              className={`agent-mark ${record.panelType}`}
              role="img"
              aria-label={panelTypeDefinitions[record.panelType].name}
            >
              {panelTypeIcons[record.panelType]}
            </span>
            <DispatchSkill record={record} host={host} />
            {record.sessionId && <CopySessionIdButton id={record.sessionId} report={host.report} />}
          </li>
        ))}
      </ul>
    </section>
  );
}
