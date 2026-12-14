import { message } from '../shared/messages';
import { contextBridge, ipcRenderer } from 'electron';
import {
  desktopChannel,
  workbenchEventChannel,
  type DesktopAPI,
  type DesktopArguments,
  type DesktopReply,
  type DesktopRequest,
  type RepliedRequest,
} from '../shared/api';

const invoke =
  <R extends RepliedRequest>(request: R) =>
  (...args: DesktopArguments<R>): Promise<DesktopReply<R>> =>
    ipcRenderer.invoke(desktopChannel(request), ...args);
const send =
  <R extends Exclude<DesktopRequest, RepliedRequest>>(request: R) =>
  (...args: DesktopArguments<R>) =>
    ipcRenderer.send(desktopChannel(request), ...args);
const forwards = {
  fetchSnapshot: invoke('fetchSnapshot'),
  createProject: invoke('createProject'),
  editProject: invoke('editProject'),
  deleteProject: invoke('deleteProject'),
  inspectDirectory: invoke('inspectDirectory'),
  fetchRepositoryChoices: invoke('fetchRepositoryChoices'),
  bindRepository: invoke('bindRepository'),
  unbindRepository: invoke('unbindRepository'),
  showForgeList: invoke('showForgeList'),
  reportForgeSidebarPresence: invoke('reportForgeSidebarPresence'),
  loadMoreForgeList: invoke('loadMoreForgeList'),
  showForgeItems: invoke('showForgeItems'),
  refreshForgeList: invoke('refreshForgeList'),
  showRepositoryChoices: invoke('showRepositoryChoices'),
  showForgeDetail: invoke('showForgeDetail'),
  reportForgeRowResting: invoke('reportForgeRowResting'),
  reportForgeItemChanged: invoke('reportForgeItemChanged'),
  performDirectAction: invoke('performDirectAction'),
  dispatch: invoke('dispatch'),
  chooseDirectory: invoke('chooseDirectory'),
  activateProject: invoke('activateProject'),
  addPanel: invoke('addPanel'),
  closePanel: invoke('closePanel'),
  placeInLayout: invoke('placeInLayout'),
  moveToTray: invoke('moveToTray'),
  saveLayout: invoke('saveLayout'),
  saveSidebar: invoke('saveSidebar'),
  checkCommand: invoke('checkCommand'),
  sendInput: invoke('sendInput'),
  resizeRun: invoke('resizeRun'),
  acknowledgeOutput: send('acknowledgeOutput'),
  reportRendererReady: invoke('reportRendererReady'),
  quit: invoke('quit'),
};
const beyondForwarding: Pick<DesktopAPI, 'saveSettings' | 'subscribe'> = {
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
contextBridge.exposeInMainWorld('workbench', { ...forwards, ...beyondForwarding } satisfies DesktopAPI);
