import { useLocalization } from '../../localization/renderer';
import { useState } from 'react';
import { encodeMessage } from '../../localization/messages';
import { panelTypes, panelTypeDefinitions } from '../../panel-types/contract';
import { panelTypeIcons } from '../../panel-types/renderer';
import { toErrorMessage } from '../../kit/caught-error';
import { showModalWhileAttached } from '../../ui/modal-dialog';
import type { PanelRequests } from './panel-requests';

export function PanelTypePicker({
  projectId,
  atPanelLimit,
  close,
  onPanelAdded,
  openLaunchCommands,
}: {
  projectId: string;
  atPanelLimit: boolean;
  close(): void;
  onPanelAdded(panelId: string): void;
  openLaunchCommands(): void;
}) {
  const { t, localizeText } = useLocalization();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ error: string; offerLaunchCommands: boolean }>();
  return (
    <dialog
      ref={showModalWhileAttached}
      className="panel-type-picker"
      aria-label={t('addPanel')}
      onCancel={close}
      onClick={event => {
        if (event.target === event.currentTarget) close();
      }}
    >
      {panelTypes.map(type => (
        <button
          key={type}
          className={`panel-type-option ${type}`}
          disabled={busy || atPanelLimit}
          onClick={async () => {
            setBusy(true);
            setFailure(undefined);
            try {
              const workbench: PanelRequests = window.workbench;
              const result = await workbench.addPanel(projectId, type);
              const { launch } = result;
              if (launch.outcome === 'started') onPanelAdded(result.panel.id);
              else if (launch.outcome === 'failed')
                setFailure({ error: encodeMessage('launchFailed'), offerLaunchCommands: true });
              else setFailure({ error: launch.reason, offerLaunchCommands: false });
            } catch (error) {
              setFailure({ error: toErrorMessage(error), offerLaunchCommands: false });
            } finally {
              setBusy(false);
            }
          }}
        >
          <span className="agent-mark">{panelTypeIcons[type]}</span>
          {panelTypeDefinitions[type].name}
        </button>
      ))}
      <button className="picker-close" aria-label={t('closePanelTypePicker')} onClick={close}>
        ×
      </button>
      {failure && (
        <p className="error-text" role="alert">
          {localizeText(failure.error)}
        </p>
      )}
      {failure?.offerLaunchCommands && (
        <button
          className="picker-settings"
          onClick={() => {
            close();
            openLaunchCommands();
          }}
        >
          {t('openLaunchCommands')}
        </button>
      )}
    </dialog>
  );
}
