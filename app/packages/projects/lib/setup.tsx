import { useLocalization } from '../../localization/renderer';
import { panelTypeIcons } from '../../panel-types/renderer';
import { useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { listAssignedPanelTypes, type ProjectDraft, type ProjectsClient } from '../contract';
import { arrangePanels, type DefaultLayout, buildLayoutBoxes } from '../../layout/contract';
import { panelTypes, panelTypeDefinitions } from '../../panel-types/contract';
import { LaunchResults, type ReportedLaunch } from './launch-results';
import { toProjectName, toProjectNameMessage, findProjectNameProblem } from './project-name';
import { presentDirectoryField } from './directory-field';
import { useInspectedDirectory, usePastedNameProblem } from './project-form';
import { toDirectoryProblemMessage } from './directory-problem';
import { toErrorMessage } from '../../kit/caught-error';
import { requireValue } from '../../kit/require-value';

function Stepper({
  label,
  value,
  decrease,
  increase,
  canDecrease,
  canIncrease,
}: {
  label: string;
  value: number;
  decrease(): void;
  increase(): void;
  canDecrease: boolean;
  canIncrease: boolean;
}) {
  const { t } = useLocalization();
  return (
    <div className="stepper">
      <button type="button" aria-label={t('decrease', { label })} disabled={!canDecrease} onClick={decrease}>
        −
      </button>
      <output>{value}</output>
      <button type="button" aria-label={t('increase', { label })} disabled={!canIncrease} onClick={increase}>
        ＋
      </button>
    </div>
  );
}
export function Setup({
  draft,
  changeDraft,
  cancel,
  onSetupFinished,
  openProject,
  report,
  openLaunchCommands,
  defaultLayout,
}: {
  draft: ProjectDraft;
  changeDraft: Dispatch<SetStateAction<ProjectDraft>>;
  cancel(): void;
  onSetupFinished(id: string): void;
  openProject(id: string): void;
  report(message: string): void;
  openLaunchCommands(): void;
  defaultLayout: DefaultLayout;
}) {
  const { t, translate } = useLocalization();
  const checked = useInspectedDirectory(draft.directory, report);
  const [nameTouched, setNameTouched] = useState(false);
  const [directoryTouched, setDirectoryTouched] = useState(false);
  const pastedName = usePastedNameProblem();
  const pastedNameProblem = pastedName.problem;
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [launchReport, setLaunchReport] = useState<{ projectId: string; launches: ReportedLaunch[] }>();
  const pending = useRef(false);
  const directoryField = presentDirectoryField({
    input: draft.directory,
    touched: directoryTouched,
    checked,
  });
  const duplicate = directoryField.problem?.kind === 'duplicate' ? directoryField.problem : undefined;
  const nameProblem = findProjectNameProblem(draft.name);
  const shownNameProblem = pastedNameProblem ?? (nameTouched || draft.name.trim() ? nameProblem : null);
  const nameMessage = shownNameProblem ? translate(toProjectNameMessage(shownNameProblem)) : '';
  const directoryMessage = directoryField.problem
    ? translate(toDirectoryProblemMessage(directoryField.problem, 'create'))
    : '';
  const assigned = panelTypes.reduce((sum, type) => sum + draft.counts[type], 0);
  const canCreate =
    !busy && !choosing && directoryField.canSave && !nameProblem && !pastedNameProblem && assigned === draft.total;
  async function chooseDirectory() {
    setChoosing(true);
    try {
      const workbench: ProjectsClient = window.workbench;
      const path = await workbench.chooseDirectory();
      if (path === null) return;
      changeDraft(current => ({
        ...current,
        directory: path,
        name: current.name.trim() ? current.name : toProjectName(path),
      }));
      pastedName.clear();
      setNameTouched(true);
      setDirectoryTouched(true);
    } catch (error) {
      report(toErrorMessage(error));
    } finally {
      setChoosing(false);
    }
  }
  const types = listAssignedPanelTypes(draft);
  const preview = Array.from({ length: Math.max(draft.total, assigned) }, (_, index) => String(index));
  const boxes = buildLayoutBoxes(arrangePanels(preview, defaultLayout)).panels;
  async function submit() {
    if (pending.current) return;
    if (!canCreate) {
      setNameTouched(true);
      setDirectoryTouched(true);
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      const workbench: ProjectsClient = window.workbench;
      const { project, launches } = await workbench.createProject(draft);
      if (launches.every(launch => launch.outcome === 'started')) onSetupFinished(project.id);
      else setLaunchReport({ projectId: project.id, launches });
    } catch (error) {
      report(toErrorMessage(error));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  if (launchReport) {
    const failed = launchReport.launches.some(launch => launch.outcome === 'failed');
    return (
      <div className="setup-scroll">
        <section className="setup">
          <h1>{t('createProject')}</h1>
          {failed && <p role="status">{t('setupLaunchFailed')}</p>}
          <LaunchResults launches={launchReport.launches} />
          <div className="setup-actions">
            {failed && (
              <button
                type="button"
                onClick={() => {
                  onSetupFinished(launchReport.projectId);
                  openLaunchCommands();
                }}
              >
                {t('openLaunchCommands')}
              </button>
            )}
            <button type="button" className="primary" autoFocus onClick={() => onSetupFinished(launchReport.projectId)}>
              {t('finish')}
            </button>
          </div>
        </section>
      </div>
    );
  }
  let allocationStatus = t('assignmentComplete');
  if (assigned < draft.total) allocationStatus = t('assignRemaining', { count: draft.total - assigned });
  else if (assigned > draft.total) allocationStatus = t('assignExcess', { count: assigned - draft.total });
  return (
    <div className="setup-scroll">
      <form
        className="setup"
        onSubmit={event => {
          event.preventDefault();
          void submit();
        }}
      >
        <h1>{t('createProject')}</h1>
        <p className="muted intro">{t('setupIntro')}</p>
        <label htmlFor="project-name">{t('projectName')}</label>
        <input
          id="project-name"
          value={draft.name}
          aria-invalid={!!nameMessage}
          aria-describedby="project-name-status"
          onBlur={() => setNameTouched(true)}
          onChange={event => {
            pastedName.clear();
            changeDraft({ ...draft, name: event.target.value });
          }}
          onPaste={pastedName.blockPasteWithControls}
          autoComplete="off"
        />
        <div id="project-name-status" className="field-status" hidden={!nameMessage} aria-live="polite">
          {nameMessage && <span className="error-text">{nameMessage}</span>}
        </div>
        <label htmlFor="project-directory">{t('localDirectory')}</label>
        <div className="directory-input">
          <input
            id="project-directory"
            value={draft.directory}
            aria-invalid={!!directoryMessage}
            aria-describedby="project-directory-status"
            onBlur={() => setDirectoryTouched(true)}
            onChange={event => changeDraft({ ...draft, directory: event.target.value })}
            placeholder="/Users/you/Projects/my-project"
            autoComplete="off"
          />
          <button
            type="button"
            aria-label={t('chooseDirectory')}
            disabled={choosing}
            onClick={() => void chooseDirectory()}
          >
            {t('browse')}
          </button>
        </div>
        <div
          id="project-directory-status"
          className="directory-status field-status"
          hidden={!directoryField.checking && !directoryMessage}
          aria-live="polite"
        >
          {directoryField.checking
            ? t('checkingDirectory')
            : directoryMessage && <span className="error-text">{directoryMessage}</span>}
          {duplicate && (
            <button type="button" className="open-existing-project" onClick={() => openProject(duplicate.projectId)}>
              {t('openExisting')}
            </button>
          )}
        </div>
        <hr />
        <label>{t('layoutPreview')}</label>
        <div
          className="preview"
          style={{ height: Math.max(264, Math.ceil(preview.length / 2) * 72) }}
          aria-label={t('readOnlyPreview')}
        >
          {preview.map((id, index) => {
            const box = requireValue(boxes.get(id), `preview panel ${id}`);
            const type = types[index];
            const position = {
              left: `${box.x * 100}%`,
              top: `${box.y * 100}%`,
              width: `${box.width * 100}%`,
              height: `${box.height * 100}%`,
            };
            return (
              <div className={`preview-panel ${type || ''}`} key={id} style={position}>
                <span className="agent-mark">{type ? panelTypeIcons[type] : '＋'}</span>
                <span>{type ? panelTypeDefinitions[type].name : t('unassigned')}</span>
                <small>{index + 1}</small>
              </div>
            );
          })}
        </div>
        <div className="quantity-row">
          <span>{t('windowCount')}</span>
          <Stepper
            label={t('windowCount')}
            value={draft.total}
            decrease={() => changeDraft({ ...draft, total: draft.total - 1 })}
            increase={() => changeDraft({ ...draft, total: draft.total + 1 })}
            canDecrease={draft.total > 1}
            canIncrease={draft.total < 10}
          />
        </div>
        <label id="allocation-label" className="allocation-label">
          {t('assignAgents')}
        </label>
        {panelTypes.map(type => (
          <div className={`quantity-row ${type}`} key={type}>
            <span>
              <span className="agent-mark">{panelTypeIcons[type]}</span>
              {panelTypeDefinitions[type].name}
            </span>
            <Stepper
              label={panelTypeDefinitions[type].name}
              value={draft.counts[type]}
              decrease={() => changeDraft({ ...draft, counts: { ...draft.counts, [type]: draft.counts[type] - 1 } })}
              increase={() => changeDraft({ ...draft, counts: { ...draft.counts, [type]: draft.counts[type] + 1 } })}
              canDecrease={draft.counts[type] > 0}
              canIncrease={assigned < draft.total}
            />
          </div>
        ))}
        <div className="allocation-status" role="status" aria-labelledby="allocation-label">
          <span>{t('assigned', { count: assigned, total: draft.total })}</span>
          <span className={assigned > draft.total ? 'error-text' : 'muted'}>{allocationStatus}</span>
        </div>
        <div className="setup-actions">
          <button type="button" onClick={cancel} disabled={busy}>
            {t('cancel')}
          </button>
          <button className="primary" type="submit" disabled={!canCreate}>
            {busy ? t('creating') : t('createAndStart')}
          </button>
        </div>
      </form>
    </div>
  );
}
