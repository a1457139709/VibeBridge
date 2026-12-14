import { message } from '../shared/messages';
import { contextBridge, ipcRenderer } from 'electron';
import {
  desktopChannel,
  desktopRequestNames,
  desktopRequests,
  workbenchEventChannel,
  type DesktopAPI,
  type DesktopRequest,
} from '../shared/api';

const forward = (request: DesktopRequest) => {
  const channel = desktopChannel(request);
  return desktopRequests[request].reply.expected
    ? (...args: unknown[]) => ipcRenderer.invoke(channel, ...args)
    : (...args: unknown[]) => ipcRenderer.send(channel, ...args);
};
const forwards = Object.fromEntries(desktopRequestNames.map(request => [request, forward(request)]));
const overrides: Pick<DesktopAPI, 'saveSettings' | 'subscribe'> = {
  saveSettings: settings =>
    ipcRenderer.invoke(desktopChannel('saveSettings'), settings).catch(() => ({
      ok: false,
      kind: 'unavailable',
      message: message('settingsUnavailable'),
    })),
  subscribe: listener => {
    const receive = (_event: Electron.IpcRendererEvent, value: Parameters<typeof listener>[0]) => listener(value);
    ipcRenderer.on(workbenchEventChannel, receive);
    return () => {
      ipcRenderer.removeListener(workbenchEventChannel, receive);
    };
  },
};
contextBridge.exposeInMainWorld('workbench', { ...forwards, ...overrides });
