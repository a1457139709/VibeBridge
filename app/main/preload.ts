import { encodeMessage } from '#packages/localization/messages';
import { contextBridge, ipcRenderer } from 'electron';
import {
  toDesktopChannel,
  desktopRequestNames,
  isRepliedRequest,
  workbenchEventChannel,
  type DesktopAPI,
  type DesktopRequest,
} from '#shared/api';

const createForwarder = (request: DesktopRequest) => {
  const channel = toDesktopChannel(request);
  return isRepliedRequest(request)
    ? (...args: unknown[]) => ipcRenderer.invoke(channel, ...args)
    : (...args: unknown[]) => ipcRenderer.send(channel, ...args);
};
const forwardersByRequest = Object.fromEntries(desktopRequestNames.map(request => [request, createForwarder(request)]));
const beyondForwarding: Pick<DesktopAPI, 'saveSettings' | 'subscribe'> = {
  saveSettings: settings =>
    ipcRenderer.invoke(toDesktopChannel('saveSettings'), settings).catch(() => ({
      ok: false,
      kind: 'unavailable',
      message: encodeMessage('settingsUnavailable'),
    })),
  subscribe: listener => {
    const forwardEvent = (_event: Electron.IpcRendererEvent, value: Parameters<typeof listener>[0]) => listener(value);
    ipcRenderer.on(workbenchEventChannel, forwardEvent);
    return () => {
      ipcRenderer.removeListener(workbenchEventChannel, forwardEvent);
    };
  },
};
contextBridge.exposeInMainWorld('workbench', { ...forwardersByRequest, ...beyondForwarding });
