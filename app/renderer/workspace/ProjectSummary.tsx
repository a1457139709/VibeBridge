import { useLocalization } from '../common/Localization';
import { useId, useImperativeHandle, useRef, useState, type Ref } from 'react';
import type { PanelView } from '#packages/panels/domain';
import { panelTypeDefinitions } from '#packages/panel-types/index';
import { attentionStateSchema, type ProcessingState } from '#packages/agent-status/processing-state';
import { panelTypeIcons } from '../common/panel-type-icons';
import { ProcessingStatusIcon } from '../common/ProcessingStatusIcon';
import { useWindowEvent } from '../common/window-events';
import { useDismissal } from '../common/popover';
import { focusAfterUpdate } from '../common/focus';
import { formatPanelTitle, formatSessionTitle } from '../panels/panel-title';

const summaryStates = ['ready', 'busy', ...attentionStateSchema.options] as const satisfies readonly ProcessingState[];
type SummaryState = (typeof summaryStates)[number];

export interface ProjectSummaryActions {
  restoreListFocus(): void;
}

export function ProjectSummary({
  panels,
  locatePanel,
  ref,
}: {
  panels: PanelView[];
  locatePanel(panel: PanelView): void;
  ref?: Ref<ProjectSummaryActions>;
}) {
  const { t } = useLocalization();
  const [openListState, setOpenListState] = useState<SummaryState>();
  const id = useId();
  const container = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLElement>(null);
  const triggersByState = useRef(new Map<SummaryState, HTMLButtonElement>());
  const focusedRunId = useRef<string>(undefined);
  const listPanelsInState = (state: SummaryState) => panels.filter(panel => panel.status === state);
  function closeList(restoreFocus = false) {
    setOpenListState(undefined);
    if (restoreFocus && openListState) {
      const trigger = triggersByState.current.get(openListState);
      if (trigger && !trigger.disabled) trigger.focus();
      else container.current?.focus();
    }
  }
  function placeList(popup: HTMLElement) {
    const summary = container.current;
    if (!summary) return;
    const box = summary.getBoundingClientRect();
    const left = Math.max(
      8,
      Math.min(box.left + (box.width - popup.offsetWidth) / 2, window.innerWidth - popup.offsetWidth - 8),
    );
    popup.style.left = `${left - box.left}px`;
  }
  function openList(state: SummaryState, fromEnd = false) {
    focusAfterUpdate(
      () => setOpenListState(state),
      () => {
        const members = list.current?.querySelectorAll<HTMLButtonElement>('li button');
        return members?.[fromEnd ? members.length - 1 : 0];
      },
    );
  }
  useImperativeHandle(ref, () => ({
    restoreListFocus() {
      const runId = focusedRunId.current;
      const shownList = list.current;
      if (!runId || !shownList || document.activeElement !== document.body) return;
      if (shownList.querySelector(`[data-run-id="${CSS.escape(runId)}"]`)) return;
      (
        shownList.querySelector<HTMLButtonElement>('li button') ??
        shownList.querySelector<HTMLButtonElement>('header button')
      )?.focus();
    },
  }));
  useWindowEvent('resize', () => {
    if (list.current) placeList(list.current);
  });
  useDismissal({
    open: !!openListState,
    isInside: target =>
      !!list.current?.contains(target) || [...triggersByState.current.values()].some(button => button.contains(target)),
    dismiss: by => closeList(by === 'escape'),
  });
  return (
    <div ref={container} className="project-summary" role="region" aria-label={t('projectSummary')} tabIndex={-1}>
      {summaryStates.map(state => {
        const count = listPanelsInState(state).length;
        const label = t('summaryEntry', { count, state: t(state) });
        return (
          <button
            key={state}
            className="summary-entry"
            aria-label={label}
            data-hint={label}
            ref={button => {
              if (button) triggersByState.current.set(state, button);
              else triggersByState.current.delete(state);
            }}
            disabled={!count}
            aria-expanded={openListState === state}
            aria-controls={openListState === state ? id : undefined}
            aria-haspopup="dialog"
            onKeyDown={event => {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                if (openListState !== state) openList(state, event.key === 'ArrowUp');
              }
            }}
            onClick={() => (openListState === state ? setOpenListState(undefined) : openList(state))}
          >
            <ProcessingStatusIcon state={state} />
            <span>
              {count}
              <span className="summary-name"> {t(state)}</span>
            </span>
          </button>
        );
      })}
      {openListState && (
        <section
          ref={popup => {
            list.current = popup;
            if (popup) placeList(popup);
          }}
          id={id}
          className="summary-list"
          role="dialog"
          aria-label={t(openListState)}
          onFocus={event => {
            focusedRunId.current = event.target.closest<HTMLElement>('[data-run-id]')?.dataset.runId;
          }}
          onBlur={event => {
            if (event.relatedTarget) focusedRunId.current = undefined;
          }}
          onKeyDown={event => {
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
            const members = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('li button')];
            if (!members.length) return;
            const index = members.findIndex(member => member === document.activeElement);
            let next = (index + (event.key === 'ArrowDown' ? 1 : -1) + members.length) % members.length;
            if (event.key === 'Home') next = 0;
            else if (event.key === 'End') next = members.length - 1;
            event.preventDefault();
            members[next].focus();
            members[next].scrollIntoView({ block: 'nearest' });
          }}
        >
          <header>
            <strong>{t(openListState)}</strong>
            <button aria-label={t('closePanelList')} onClick={() => closeList(true)}>
              ×
            </button>
          </header>
          <ul>
            {listPanelsInState(openListState).map(panel => {
              const title = formatSessionTitle(t, panel);
              return (
                <li key={panel.run?.id} data-run-id={panel.run?.id}>
                  <button
                    className={`summary-panel ${panel.type}`}
                    data-hint={formatPanelTitle(t, panel)}
                    onClick={() => {
                      setOpenListState(undefined);
                      locatePanel(panel);
                    }}
                  >
                    <span className="agent-mark" aria-hidden="true">
                      {panelTypeIcons[panel.type]}
                    </span>
                    <span className="session-title">{title}</span>
                    <small>{panelTypeDefinitions[panel.type].name}</small>
                  </button>
                </li>
              );
            })}
          </ul>
          {!listPanelsInState(openListState).length && <p className="muted">{t('noMatchingPanels')}</p>}
        </section>
      )}
    </div>
  );
}
