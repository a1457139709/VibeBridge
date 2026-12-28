import { useLocalization } from '../common/Localization';
import { panelTypeIcons } from '../common/panel-type-icons';
import { useRef, useState, type Dispatch, type SetStateAction } from 'react';
import {
  arrangePanels,
  listAssignedPanelTypes,
  type DefaultLayout,
  type LaunchResult,
  type ProjectDraft,
} from '../../shared/model';
import { panelTypes, panelTypeDefinitions } from '../../shared/panel-types';
import { LaunchResults } from './LaunchResults';
import { buildLayoutBoxes } from '../../shared/layout';
import { toProjectName, toProjectNameMessage, findProjectNameProblem } from '../../shared/project-name';
import { presentDirectoryField } from './directory-field';
import { useInspectedDirectory, usePastedNameProblem } from './project-form';
import { toDirectoryProblemMessage } from '../../shared/directory-problem';
import { toErrorMessage } from '../../shared/caught-error';
import { requireValue } from '../common/required';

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
export function ProjectSetup({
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
  const inspectedDirectory = useInspectedDirectory(draft.directory, report);
  const [nameTouched, setNameTouched] = useState(false);
  const [directoryTouched, setDirectoryTouched] = useState(false);
  const pastedName = usePastedNameProblem();
  const pastedNameProblem = pastedName.problem;
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [launchReport, setLaunchReport] = useState<{ projectId: string; launches: LaunchResult[] }>();
  const pending = useRef(false);
  const directoryField = presentDirectoryField({
    input: draft.directory,
    touched: directoryTouched,
    inspectedDirectory,
  });
  const existingProjectId = directoryField.problem?.kind === 'duplicate' ? directoryField.problem.projectId : undefined;
  const nameProblem = findProjectNameProblem(draft.name);
  const shownNameProblem = pastedNameProblem ?? (nameTouched || draft.name.trim() ? nameProblem : null);
  const nameMessage = shownNameProblem ? translate(toProjectNameMessage(shownNameProblem)) : '';
  const directoryMessage = directoryField.problem
    ? translate(toDirectoryProblemMessage(directoryField.problem, 'create'))
    : '';
  const assignedCount = panelTypes.reduce((sum, type) => sum + draft.panelCountsByType[type], 0);
  const canCreate =
    !busy &&
    !choosing &&
    directoryField.canSave &&
    !nameProblem &&
    !pastedNameProblem &&
    assignedCount === draft.panelCount;
  async function chooseDirectory() {
    setChoosing(true);
    try {
      const path = await window.workbench.chooseDirectory();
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
  const previewPanelIds = Array.from({ length: Math.max(draft.panelCount, assignedCount) }, (_, index) =>
    String(index),
  );
  const boxes = buildLayoutBoxes(arrangePanels(previewPanelIds, defaultLayout)).boxesByPanelId;
  async function submitDraft() {
    if (pending.current) return;
    if (!canCreate) {
      setNameTouched(true);
      setDirectoryTouched(true);
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      const { project, launches } = await window.workbench.createProject(draft);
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
  if (assignedCount < draft.panelCount)
    allocationStatus = t('assignRemaining', { count: draft.panelCount - assignedCount });
  else if (assignedCount > draft.panelCount)
    allocationStatus = t('assignExcess', { count: assignedCount - draft.panelCount });
  return (
    <div className="setup-scroll">
      <form
        className="setup"
        onSubmit={event => {
          event.preventDefault();
          void submitDraft();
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
          {existingProjectId && (
            <button type="button" className="open-existing-project" onClick={() => openProject(existingProjectId)}>
              {t('openExisting')}
            </button>
          )}
        </div>
        <hr />
        <label>{t('layoutPreview')}</label>
        <div
          className="preview"
          style={{ height: Math.max(264, Math.ceil(previewPanelIds.length / 2) * 72) }}
          aria-label={t('readOnlyPreview')}
        >
          {previewPanelIds.map((id, index) => {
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
            value={draft.panelCount}
            decrease={() => changeDraft({ ...draft, panelCount: draft.panelCount - 1 })}
            increase={() => changeDraft({ ...draft, panelCount: draft.panelCount + 1 })}
            canDecrease={draft.panelCount > 1}
            canIncrease={draft.panelCount < 10}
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
              value={draft.panelCountsByType[type]}
              decrease={() =>
                changeDraft({
                  ...draft,
                  panelCountsByType: { ...draft.panelCountsByType, [type]: draft.panelCountsByType[type] - 1 },
                })
              }
              increase={() =>
                changeDraft({
                  ...draft,
                  panelCountsByType: { ...draft.panelCountsByType, [type]: draft.panelCountsByType[type] + 1 },
                })
              }
              canDecrease={draft.panelCountsByType[type] > 0}
              canIncrease={assignedCount < draft.panelCount}
            />
          </div>
        ))}
        <div className="allocation-status" role="status" aria-labelledby="allocation-label">
          <span>{t('assigned', { count: assignedCount, total: draft.panelCount })}</span>
          <span className={assignedCount > draft.panelCount ? 'error-text' : 'muted'}>{allocationStatus}</span>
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
