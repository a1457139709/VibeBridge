import { useId, useRef, useState, type ReactNode } from 'react';
import { useLocalization } from '../../localization/renderer';
import { focusAfterUpdate } from '../../ui/focus';
import { useForgeSidebarEvents } from './forge-sidebar-events';
import { useRepositoryChoicesShownReport } from './sidebar-reports';
import type { ForgeSidebarClient, SidebarProject } from '../contract';
import { isSameRepository, type RepositoryReference } from '../../forge/contract';
import type { ShownRepositoryChoices } from '../contract';
import { RepositoryList } from './repository-list';
import { toErrorMessage } from '../../kit/caught-error';
import './sidebar-binding.css';

function useRepositoryChoices({ id: projectId }: SidebarProject) {
  const [choices, setChoices] = useState<ShownRepositoryChoices>(null);
  const [callFailure, setCallFailure] = useState<string | null>(null);
  const failed = (error: unknown) => setCallFailure(toErrorMessage(error));
  const workbench: ForgeSidebarClient = window.workbench;
  useForgeSidebarEvents(event => {
    if (event.kind !== 'repositoryChoices' || event.projectId !== projectId) return;
    setChoices(event.choices);
    setCallFailure(null);
  });
  useRepositoryChoicesShownReport(projectId, failed);
  return {
    choices,
    callFailure,
    listed: choices?.ok ? choices.value : undefined,
    retry: () => void workbench.showRepositoryChoices(projectId).catch(failed),
  };
}

function useBindingCall() {
  const { localizeText } = useLocalization();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  return {
    busy,
    errorAlert: error && (
      <p className="error-text" role="alert">
        {localizeText(error)}
      </p>
    ),
    async run(call: () => Promise<void>, onSucceeded?: () => void) {
      if (busy) return;
      setBusy(true);
      setError('');
      try {
        await call();
        onSucceeded?.();
      } catch (failure) {
        setError(toErrorMessage(failure));
      } finally {
        setBusy(false);
      }
    },
  };
}

export function UnboundProjectPane({ project }: { project: SidebarProject }) {
  const { t } = useLocalization();
  const { choices, callFailure, listed, retry } = useRepositoryChoices(project);
  const [choosingOther, setChoosingOther] = useState(false);
  const [picked, setPicked] = useState<RepositoryReference>();
  const call = useBindingCall();
  const workbench: ForgeSidebarClient = window.workbench;
  const chooseOther = useRef<HTMLButtonElement>(null);
  const cardLabel = useId();
  const selection = listed ? (picked ?? listed.origin ?? null) : null;
  const bind = (repository: RepositoryReference) =>
    void call.run(() => workbench.bindRepository(project.id, repository));
  const origin = listed?.origin;
  if (!choices && !callFailure)
    return (
      <div className="binding-pane">
        <span className="muted">{t('loadingRepositories')}</span>
      </div>
    );
  if (origin && !choosingOther)
    return (
      <div className="binding-pane binding-card" role="group" aria-labelledby={cardLabel}>
        <p id={cardLabel}>{t('projectUnbound', { forge: project.forge.name })}</p>
        <div className="binding-origin">
          <span className="muted">{t('originPointsAt')}</span>
          <b className="repository-path">{origin.path}</b>
        </div>
        {call.errorAlert}
        <button className="primary" disabled={call.busy} onClick={() => bind(origin)}>
          {call.busy ? t('binding') : t('bindTo', { repository: origin.path })}
        </button>
        <button className="binding-link" ref={chooseOther} onClick={() => setChoosingOther(true)}>
          {t('chooseOtherRepository')}
        </button>
      </div>
    );
  let bindLabel = t('bind');
  if (call.busy) bindLabel = t('binding');
  else if (selection) bindLabel = t('bindTo', { repository: selection.path });
  return (
    <div className="binding-pane">
      <b>{t('bindForgeRepository', { forge: project.forge.name })}</b>
      <p className="muted binding-hint">
        {listed && !origin ? t('originNotListed', { forge: project.forge.name }) : t('bindHint')}
      </p>
      {choosingOther && (
        <button
          className="binding-link"
          onClick={() =>
            focusAfterUpdate(
              () => {
                setChoosingOther(false);
                setPicked(undefined);
              },
              () => chooseOther.current,
            )
          }
        >
          {t('bindingBack')}
        </button>
      )}
      <RepositoryList
        forge={project.forge}
        choices={choices}
        callFailure={callFailure}
        retry={retry}
        boundRepository={null}
        selection={selection}
        pick={setPicked}
        disabled={call.busy}
        autoFocus={choosingOther}
      />
      {call.errorAlert}
      <div className="binding-actions">
        <button className="primary" disabled={!selection || call.busy} onClick={() => selection && bind(selection)}>
          {bindLabel}
        </button>
      </div>
    </div>
  );
}

export function BindingChangePane({
  project,
  back,
}: {
  project: SidebarProject & { repository: RepositoryReference };
  back(): void;
}) {
  const { t } = useLocalization();
  const boundRepository = project.repository;
  const { choices, callFailure, listed, retry } = useRepositoryChoices(project);
  const [picked, setPicked] = useState<RepositoryReference>();
  const [unbinding, setUnbinding] = useState(false);
  const workbench: ForgeSidebarClient = window.workbench;
  const call = useBindingCall();
  const unbindChoice = useRef<HTMLButtonElement>(null);
  const rebindTarget = listed && picked && !isSameRepository(picked, boundRepository) ? picked : undefined;
  let consequence: ReactNode = null;
  const consequenceId = useId();
  const describedByConsequence = `${consequenceId}-what ${consequenceId}-impact`;
  const consequenceOf = (what: string, impact: string) => (
    <p className="binding-consequence">
      <span id={`${consequenceId}-what`}>{what}</span>
      <span id={`${consequenceId}-impact`}>{impact}</span>
    </p>
  );
  if (unbinding) consequence = consequenceOf(t('unbindConsequence'), t('unbindImpact'));
  else if (rebindTarget)
    consequence = consequenceOf(t('rebindConsequence', { repository: rebindTarget.path }), t('rebindImpact'));
  let rebindLabel = t('rebind');
  if (call.busy) rebindLabel = t('changingBinding');
  else if (rebindTarget) rebindLabel = t('rebindTo', { repository: rebindTarget.path });
  return (
    <div className="binding-pane">
      <button className="binding-link" onClick={back}>
        {t('bindingBack')}
      </button>
      <div className="binding-now">
        {t('currentBinding')}
        <b>{boundRepository.path}</b>
      </div>
      <RepositoryList
        forge={project.forge}
        choices={choices}
        callFailure={callFailure}
        retry={retry}
        boundRepository={boundRepository}
        selection={picked ?? null}
        pick={repository => {
          setPicked(repository);
          setUnbinding(false);
        }}
        disabled={call.busy}
        autoFocus
      />
      {consequence}
      {call.errorAlert}
      <div className="binding-actions">
        {unbinding ? (
          <>
            <span className="binding-spacer" />
            <button
              ref={unbindChoice}
              disabled={call.busy}
              onClick={() =>
                focusAfterUpdate(
                  () => setUnbinding(false),
                  () => unbindChoice.current,
                )
              }
            >
              {t('cancel')}
            </button>
            <button
              className="danger"
              disabled={call.busy}
              aria-describedby={describedByConsequence}
              onClick={() => void call.run(() => workbench.unbindRepository(project.id), back)}
            >
              {call.busy ? t('changingBinding') : t('unbind')}
            </button>
          </>
        ) : (
          <>
            <button
              className="binding-link danger"
              ref={unbindChoice}
              disabled={call.busy}
              onClick={() =>
                focusAfterUpdate(
                  () => {
                    setPicked(undefined);
                    setUnbinding(true);
                  },
                  () => unbindChoice.current,
                )
              }
            >
              {t('unbind')}
            </button>
            <span className="binding-spacer" />
            <button
              className="primary"
              disabled={!rebindTarget || call.busy}
              aria-describedby={rebindTarget ? describedByConsequence : undefined}
              onClick={() =>
                rebindTarget && void call.run(() => workbench.bindRepository(project.id, rebindTarget), back)
              }
            >
              {rebindLabel}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
