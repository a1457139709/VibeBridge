import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell, type MessageBoxOptions } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Workbench, WorkbenchOpenError } from './workbench';
import { Language } from '../shared/model';
import { createLocalization } from '../shared/localization/localization';
import { encodeMessage } from '../shared/messages';
import { readLoginEnvironment } from '../terminal/environment';
import { toErrorMessage } from '../shared/caught-error';
import {
  toDesktopChannel,
  desktopRequests,
  repliedRequestNames,
  workbenchEventChannel,
  type DesktopArguments,
  type DesktopReply,
  type DesktopRequest,
  type RepliedRequest,
} from '../shared/api';
import type { z } from 'zod';

app.setName('VibeBridge');
if (process.env.VIBEBRIDGE_DATA_DIR) app.setPath('userData', process.env.VIBEBRIDGE_DATA_DIR);
let window: BrowserWindow | undefined;
let workbenchPromise: Promise<Workbench>;
let exiting = false;
let confirming = false;
let language: Language = Language.en;
const loginPathMergePromise = readLoginEnvironment()
  .then(environment => {
    const entries = [...(process.env.PATH ?? '').split(':'), ...(environment.PATH ?? '').split(':')].filter(Boolean);
    process.env.PATH = [...new Set(entries)].join(':');
  })
  .catch(() => {});

const readWindowBackground = () => (nativeTheme.shouldUseDarkColors ? '#141414' : '#f5f5f5');
function applyLanguage(next: Language) {
  language = next;
  const { t } = createLocalization(language);
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'VibeBridge',
        submenu: [
          { role: 'about', label: t('about') },
          { type: 'separator' },
          { role: 'hide', label: t('hideWorkbench') },
          { role: 'hideOthers', label: t('hideOthers') },
          { role: 'unhide', label: t('showAll') },
          { type: 'separator' },
          { role: 'quit', label: t('quitWorkbench') },
        ],
      },
      {
        label: t('editMenu'),
        submenu: [
          { role: 'undo', label: t('undo') },
          { role: 'redo', label: t('redo') },
          { type: 'separator' },
          { role: 'cut', label: t('cut') },
          { role: 'copy', label: t('copy') },
          { role: 'paste', label: t('paste') },
          { role: 'selectAll', label: t('selectAll') },
        ],
      },
      {
        label: t('windowMenu'),
        submenu: [
          { role: 'minimize', label: t('minimize') },
          { role: 'zoom', label: t('zoom') },
        ],
      },
    ]),
  );
}

const showMessageBox = (options: MessageBoxOptions) =>
  window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options);

async function requestQuit() {
  if (exiting || confirming) return;
  confirming = true;
  const { t, localizeText } = createLocalization(language);
  const answer = await showMessageBox({
    type: 'question',
    message: t('quitQuestion'),
    detail: t('quitDetail'),
    buttons: [t('cancel'), t('quit')],
    defaultId: 0,
    cancelId: 0,
  });
  if (answer.response === 0) {
    confirming = false;
    return;
  }
  try {
    await (await workbenchPromise).quit();
  } catch (error) {
    await showMessageBox({
      type: 'error',
      message: t('quitError'),
      detail: localizeText(toErrorMessage(error)),
    });
  }
  exiting = true;
  app.quit();
}

app.on('before-quit', event => {
  if (!exiting) {
    event.preventDefault();
    void requestQuit();
  }
});
app.on('window-all-closed', () => {
  if (exiting) app.quit();
});

void app.whenReady().then(async () => {
  const pageUrl = pathToFileURL(join(__dirname, 'renderer/index.html')).href;
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    title: 'VibeBridge',
    titleBarStyle: 'hiddenInset',
    backgroundColor: readWindowBackground(),
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window = mainWindow;
  nativeTheme.on('updated', () => {
    if (!mainWindow.isDestroyed()) mainWindow.setBackgroundColor(readWindowBackground());
  });
  mainWindow.on('close', event => {
    if (!exiting) {
      event.preventDefault();
      void requestQuit();
    }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:\/\/|mailto:)/i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', event => event.preventDefault());
  applyLanguage(language);
  workbenchPromise = Workbench.open(app.getPath('userData'));
  void workbenchPromise.then(
    workbench => {
      applyLanguage(workbench.settings.currentSettings.language);
      nativeTheme.themeSource = workbench.settings.currentSettings.theme;
      workbench.settings.subscribe(change => {
        if (change.keys.includes('language')) applyLanguage(change.settings.language);
        if (change.keys.includes('theme')) nativeTheme.themeSource = change.settings.theme;
      });
    },
    error => {
      if (error instanceof WorkbenchOpenError) applyLanguage(error.language);
      return dialog.showMessageBox(mainWindow, {
        type: 'error',
        message: createLocalization(language).t('workbenchReadFailed'),
        detail: createLocalization(language).localizeText(toErrorMessage(error)),
      });
    },
  );
  const isFromPage = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) =>
    event.sender === mainWindow.webContents && event.senderFrame?.url === pageUrl;
  const readArguments = <R extends DesktopRequest>(request: R, args: unknown[]): DesktopArguments<R> => {
    const schema: z.ZodType<DesktopArguments<R>> = desktopRequests[request].arguments;
    const parsed = schema.safeParse(args);
    if (!parsed.success) throw new Error(encodeMessage('requestInvalid'));
    return parsed.data;
  };
  let ready = false;
  type DesktopHandlers = {
    [R in RepliedRequest]: (
      workbench: Workbench,
      ...args: DesktopArguments<R>
    ) => DesktopReply<R> | Promise<DesktopReply<R>>;
  };
  const handlersByRequest: DesktopHandlers = {
    fetchSnapshot: workbench => workbench.buildSnapshot(),
    createProject: (workbench, draft) => workbench.createProject(draft),
    editProject: (workbench, id, request) => workbench.editProject(id, request),
    deleteProject: (workbench, id) => workbench.deleteProject(id),
    inspectDirectory: (workbench, directory) => workbench.inspectDirectory(directory),
    fetchRepositoryChoices: (workbench, id, directory) => workbench.fetchRepositoryChoices(id, directory),
    bindRepository: (workbench, id, repository) => workbench.bindRepository(id, repository),
    unbindRepository: (workbench, id) => workbench.unbindRepository(id),
    showForgeList: (workbench, id, view) => workbench.repositories.sidebar.showList(id, view),
    reportForgeSidebarPresence: (workbench, presence) => workbench.repositories.sidebar.reportPresence(presence),
    loadMoreForgeList: (workbench, id) => workbench.repositories.sidebar.fetchNextPage(id),
    showForgeItems: (workbench, id, numbers) => workbench.repositories.sidebar.recordItemsInView(id, numbers),
    refreshForgeList: async (workbench, id) => {
      await workbench.refreshForgeList(id);
      await workbench.correctBindingPath(id);
    },
    showRepositoryChoices: (workbench, id) => workbench.repositories.sidebar.showRepositoryChoices(id),
    showForgeDetail: (workbench, id, item) => workbench.repositories.sidebar.showDetail(id, item),
    reportForgeRowResting: (workbench, id, item) => workbench.repositories.sidebar.scheduleDetailPrefetch(id, item),
    reportForgeItemChanged: (workbench, id, item) => workbench.repositories.sidebar.refetchChangedItem(id, item),
    dispatchIssue: (workbench, id, request) => workbench.dispatchIssue(id, request),
    performDirectAction: (workbench, id, action) => workbench.performDirectAction(id, action),
    activateProject: (workbench, id) => workbench.activateProject(id),
    addPanel: (workbench, project, panelType) => workbench.addPanel(project, panelType),
    closePanel: (workbench, project, panel) => workbench.closePanel(project, panel),
    placePanelInLayout: (workbench, project, placement) => workbench.placePanelInLayout(project, placement),
    movePanelToTray: (workbench, project, panel) => workbench.movePanelToTray(project, panel),
    saveLayout: (workbench, project, layout) => workbench.saveLayout(project, layout),
    saveSidebar: (workbench, sidebar, preferences) => workbench.saveSidebar(sidebar, preferences),
    saveSettings: (workbench, patch) => workbench.settings.save(patch),
    checkCommand: (workbench, command) => workbench.supervision.checkCommand(command),
    sendInput: (workbench, run, data) => workbench.supervision.sendInput(run, data),
    resizeRun: (workbench, run, size) => workbench.supervision.resizeRun(run, size),
    chooseDirectory: async () => {
      const { t } = createLocalization(language);
      const choice = await dialog.showOpenDialog(mainWindow, {
        title: t('chooseDirectory'),
        buttonLabel: t('selectDirectory'),
        properties: ['openDirectory'],
      });
      return choice.canceled ? null : choice.filePaths[0];
    },
    quit: () => {
      void requestQuit();
    },
    reportRendererReady: async workbench => {
      if (ready) return;
      ready = true;
      workbench.subscribe(event => {
        if (!mainWindow.isDestroyed()) mainWindow.webContents.send(workbenchEventChannel, event);
      });
      const activeProjectId = workbench.buildSnapshot().activeProjectId;
      if (activeProjectId) await workbench.activateProject(activeProjectId);
    },
  };
  const registerHandler = <R extends RepliedRequest>(request: R) => {
    const handler: DesktopHandlers[R] = handlersByRequest[request];
    ipcMain.handle(toDesktopChannel(request), async (event, ...args: unknown[]) => {
      if (!isFromPage(event)) throw new Error(encodeMessage('requestInvalid'));
      const parsed = readArguments(request, args);
      await loginPathMergePromise;
      try {
        return await handler(await workbenchPromise, ...parsed);
      } catch (error) {
        if (error instanceof WorkbenchOpenError)
          throw new Error(createLocalization(error.language).localizeText(error.message));
        throw error;
      }
    });
  };
  for (const request of repliedRequestNames) registerHandler(request);
  ipcMain.on(toDesktopChannel('acknowledgeOutput'), (event, ...args: unknown[]) => {
    if (!isFromPage(event)) return;
    const acknowledged = desktopRequests.acknowledgeOutput.arguments.safeParse(args);
    if (!acknowledged.success) return;
    const [run, characters] = acknowledged.data;
    void workbenchPromise.then(workbench => workbench.supervision.acknowledgeOutput(run, characters));
  });
  await mainWindow.loadURL(pageUrl);
});
