import { useId, useRef, useState, type ReactNode } from 'react';
import { useLocalization } from '../common/Localization';
import { focusAfterUpdate } from '../common/focus';
import { useMainProcessEvents } from '../common/main-process';
import { useRepositoryChoicesShownReport } from './sidebar-reports';
import type { ProjectView } from '../../shared/model';
import { isSameRepository, type RepositoryReference } from '../../packages/forge/domain';
import type { ShownRepositoryChoices } from '../../packages/forge-sidebar/protocol';
import { RepositoryList } from './RepositoryList';
import { toErrorMessage } from '../../shared/caught-error';
import './sidebar-binding.css';

function useRepositoryChoices({ id: projectId }: ProjectView) {
  const [choices, setChoices] = useState<ShownRepositoryChoices>(null);
  const [callFailure, setCallFailure] = useState<string | null>(null);
  const recordFailure = (error: unknown) => setCallFailure(toErrorMessage(error));
  useMainProcessEvents(event => {
    if (event.kind !== 'repositoryChoices' || event.projectId !== projectId) return;
    setChoices(event.choices);
    setCallFailure(null);
  });
  useRepositoryChoicesShownReport(projectId, recordFailure);
  return {
    choices,
    callFailure,
    listedChoices: choices?.ok ? choices.value : undefined,
    retry: () => void window.workbench.showRepositoryChoices(projectId).catch(recordFailure),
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

export function UnboundProjectPane({ project }: { project: ProjectView }) {
  const { t } = useLocalization();
  const { choices, callFailure, listedChoices, retry } = useRepositoryChoices(project);
  const [choosingOther, setChoosingOther] = useState(false);
  const [pickedRepository, setPickedRepository] = useState<RepositoryReference>();
  const bindingCall = useBindingCall();
  const chooseOtherButton = useRef<HTMLButtonElement>(null);
  const cardLabelId = useId();
  const selection = listedChoices ? (pickedRepository ?? listedChoices.origin ?? null) : null;
  const bindRepository = (repository: RepositoryReference) =>
    void bindingCall.run(() => window.workbench.bindRepository(project.id, repository));
  const origin = listedChoices?.origin;
  if (!choices && !callFailure)
    return (
      <div className="binding-pane">
        <span className="muted">{t('loadingRepositories')}</span>
      </div>
    );
  if (origin && !choosingOther)
    return (
      <div className="binding-pane binding-card" role="group" aria-labelledby={cardLabelId}>
        <p id={cardLabelId}>{t('projectUnbound', { forge: project.forge.name })}</p>
        <div className="binding-origin">
          <span className="muted">{t('originPointsAt')}</span>
          <b className="repository-path">{origin.path}</b>
        </div>
        {bindingCall.errorAlert}
        <button className="primary" disabled={bindingCall.busy} onClick={() => bindRepository(origin)}>
          {bindingCall.busy ? t('binding') : t('bindTo', { repository: origin.path })}
        </button>
        <button className="binding-link" ref={chooseOtherButton} onClick={() => setChoosingOther(true)}>
          {t('chooseOtherRepository')}
        </button>
      </div>
    );
  let bindLabel = t('bind');
  if (bindingCall.busy) bindLabel = t('binding');
  else if (selection) bindLabel = t('bindTo', { repository: selection.path });
  return (
    <div className="binding-pane">
      <b>{t('bindForgeRepository', { forge: project.forge.name })}</b>
      <p className="muted binding-hint">
        {listedChoices && !origin ? t('originNotListed', { forge: project.forge.name }) : t('bindHint')}
      </p>
      {choosingOther && (
        <button
          className="binding-link"
          onClick={() =>
            focusAfterUpdate(
              () => {
                setChoosingOther(false);
                setPickedRepository(undefined);
              },
              () => chooseOtherButton.current,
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
        pick={setPickedRepository}
        disabled={bindingCall.busy}
        autoFocus={choosingOther}
      />
      {bindingCall.errorAlert}
      <div className="binding-actions">
        <button
          className="primary"
          disabled={!selection || bindingCall.busy}
          onClick={() => selection && bindRepository(selection)}
        >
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
  project: ProjectView & { repository: RepositoryReference };
  back(): void;
}) {
  const { t } = useLocalization();
  const boundRepository = project.repository;
  const { choices, callFailure, listedChoices, retry } = useRepositoryChoices(project);
  const [pickedRepository, setPickedRepository] = useState<RepositoryReference>();
  const [unbinding, setUnbinding] = useState(false);
  const bindingCall = useBindingCall();
  const unbindChoice = useRef<HTMLButtonElement>(null);
  const rebindTarget =
    listedChoices && pickedRepository && !isSameRepository(pickedRepository, boundRepository)
      ? pickedRepository
      : undefined;
  let consequence: ReactNode = null;
  const consequenceId = useId();
  const describedByConsequence = `${consequenceId}-what ${consequenceId}-impact`;
  const renderConsequence = (what: string, impact: string) => (
    <p className="binding-consequence">
      <span id={`${consequenceId}-what`}>{what}</span>
      <span id={`${consequenceId}-impact`}>{impact}</span>
    </p>
  );
  if (unbinding) consequence = renderConsequence(t('unbindConsequence'), t('unbindImpact'));
  else if (rebindTarget)
    consequence = renderConsequence(t('rebindConsequence', { repository: rebindTarget.path }), t('rebindImpact'));
  let rebindLabel = t('rebind');
  if (bindingCall.busy) rebindLabel = t('changingBinding');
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
        selection={pickedRepository ?? null}
        pick={repository => {
          setPickedRepository(repository);
          setUnbinding(false);
        }}
        disabled={bindingCall.busy}
        autoFocus
      />
      {consequence}
      {bindingCall.errorAlert}
      <div className="binding-actions">
        {unbinding ? (
          <>
            <span className="binding-spacer" />
            <button
              ref={unbindChoice}
              disabled={bindingCall.busy}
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
              disabled={bindingCall.busy}
              aria-describedby={describedByConsequence}
              onClick={() => void bindingCall.run(() => window.workbench.unbindRepository(project.id), back)}
            >
              {bindingCall.busy ? t('changingBinding') : t('unbind')}
            </button>
          </>
        ) : (
          <>
            <button
              className="binding-link danger"
              ref={unbindChoice}
              disabled={bindingCall.busy}
              onClick={() =>
                focusAfterUpdate(
                  () => {
                    setPickedRepository(undefined);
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
              disabled={!rebindTarget || bindingCall.busy}
              aria-describedby={rebindTarget ? describedByConsequence : undefined}
              onClick={() =>
                rebindTarget &&
                void bindingCall.run(() => window.workbench.bindRepository(project.id, rebindTarget), back)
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
