import { createRoot } from 'react-dom/client';
import { App } from '../Workbench';
import type { DesktopAPI } from '../../shared/api';
import type { Language, Layout, PanelView, Snapshot, WorkbenchEvent } from '../../shared/model';
import { fromAny, fromPartial } from '@total-typescript/shoehorn';
import { panelTypeDefinitions } from '../../shared/panel-types';
import { panelTypeIcons } from '../common/panel-type-icons';
import type { ProcessingState } from '../../shared/processing-status';
import { defaultSettings } from '../../shared/settings/settings';
import { localize } from '../../shared/localization/localization';
import { agentPanelTitle, sessionTitle } from '../panels/panel-title';
import '@xterm/xterm/css/xterm.css';
import '../style.css';
import '../panels/agent-panel.css';
import '../settings/settings-page.css';
import '../panels/terminal.css';
import '../common/processing-status.css';
import '../workspace/project-summary.css';
import '../workspace/panel-tray.css';
import '../workspace/workspace-dock.css';
import '../projects/project-navigation.css';

const params = new URLSearchParams(location.search);
const language: Language = params.get('lang') === 'zh-CN' ? 'zh-CN' : 'en';
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';

const longTitle =
  'red@Mac: ~/Project/VibeBridge/.claude/worktrees/terminal-title-raw/app/renderer/workspace/components/really/deep/x';

const terminalDefinition = {
  name: 'Terminal',
  defaultCommand: 'zsh',
  title: (raw: string) => raw.trim() || undefined,
};
Reflect.set(panelTypeDefinitions, 'terminal', terminalDefinition);
Reflect.set(panelTypeIcons, 'terminal', '❯');
const terminalStyle = document.createElement('style');
terminalStyle.textContent = ".terminal { --brand: #5b6470; } :root[data-theme='dark'] .terminal { --brand: #a3acb8; }";
document.head.append(terminalStyle);

interface PanelFixture {
  id: string;
  type: 'terminal' | 'claude' | 'codex' | 'pi';
  rawTitle: string | null;
  status?: ProcessingState;
}
const definitionOf = (type: PanelFixture['type']) =>
  type === 'terminal' ? terminalDefinition : panelTypeDefinitions[type];
const panel = ({ id, type, rawTitle, status }: PanelFixture): PanelView => {
  const title = rawTitle === null ? undefined : definitionOf(type).title(rawTitle);
  const run = { id: `run-${id}`, panelId: id, projectId: 'vibebridge', state: 'running' as const };
  return { id, type: fromAny(type), status, run: title === undefined ? run : { ...run, title } };
};
const terminal = (id: string, rawTitle: string | null) => panel({ id, type: 'terminal', rawTitle });

const residentPanels = [
  terminal('t-home', 'red@Mac: ~/Project/VibeBridge'),
  terminal('t-deep', 'red@Mac: ~/Project/VibeBridge/app/renderer/workspace'),
  panel({ id: 'claude', type: 'claude', rawTitle: '✳ Refactor panel titles', status: 'busy' }),
  terminal('t-vim', 'vim README.md'),
  terminal('t-none-1', null),
  panel({ id: 'codex', type: 'codex', rawTitle: '⠋ Fix tray overflow | VibeBridge', status: 'needs-input' }),
];
const ephemeralPanels = [
  terminal('t-npm', 'npm run dev'),
  terminal('t-zsh', 'zsh'),
  terminal('t-starship', '~/Project/VibeBridge'),
  terminal('t-long', longTitle.slice(0, 120)),
  terminal('t-none-2', null),
  panel({ id: 'pi', type: 'pi', rawTitle: 'π - Review names - VibeBridge', status: 'done' }),
];
const pair = (first: string, second: string): Layout => ({
  axis: 'row',
  ratio: 0.5,
  first: { panel: first },
  second: { panel: second },
});
const layout: Layout = {
  axis: 'column',
  ratio: 0.5,
  first: { axis: 'row', ratio: 1 / 3, first: { panel: 't-home' }, second: pair('t-deep', 'claude') },
  second: { axis: 'row', ratio: 1 / 3, first: { panel: 't-vim' }, second: pair('t-none-1', 'codex') },
};

const snapshot: Snapshot = {
  navigation: { visible: true, width: 260 },
  forgeSidebar: { visible: false, width: 380 },
  activeProjectId: 'vibebridge',
  settings: { ...defaultSettings(), language, theme },
  settingsConflicts: [],
  startupTheme: theme,
  resolvedTheme: theme,
  errors: [],
  projects: [
    {
      id: 'vibebridge',
      name: 'VibeBridge',
      directory: '/Users/red/Project/VibeBridge',
      layout,
      residentPanels,
      ephemeralPanels,
      repository: null,
      forge: { name: 'GitHub', cli: 'gh', installUrl: 'https://cli.github.com', loginCommand: 'gh auth login' },
      capabilities: {
        subIssues: true,
        blocking: true,
        requiredChecks: true,
        mergeQueue: false,
        mergeMethods: ['squash'],
      },
      dispatches: [],
    },
  ],
};

const prompts: Record<string, string> = {
  't-home': 'red@Mac VibeBridge % ',
  't-deep': 'red@Mac workspace % ',
  't-vim': '~\r\n~\r\n"README.md" 120L, 4096B',
  't-none-1': '$ ',
  't-none-2': '$ ',
  't-npm': '> vibebridge@0.1.0 dev\r\n> npm run build && npm start\r\n',
  't-zsh': '% ',
  't-starship': '~/Project/VibeBridge on  main\r\n❯ ',
  't-long': 'red@Mac x % ',
  claude: '✳ Refactoring panel titles…\r\n',
  codex: 'Codex is waiting for your input\r\n',
  pi: 'π done\r\n',
};

const listeners = new Set<(event: WorkbenchEvent) => void>();
const api: Partial<DesktopAPI> = {
  fetchSnapshot: async () => structuredClone(snapshot),
  subscribe: listener => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  reportRendererReady: async () => {
    setTimeout(() => {
      for (const [id, data] of Object.entries(prompts))
        for (const listener of listeners) listener({ kind: 'output', runId: `run-${id}`, data });
    }, 300);
  },
  acknowledgeOutput: () => {},
};
window.workbench = fromPartial<DesktopAPI>(
  new Proxy(api, {
    get: (target, key) => (key in target ? Reflect.get(target, key) : async () => undefined),
  }),
);

const root = document.getElementById('root');
if (root) createRoot(root).render(<App />);

const bar = document.createElement('div');
bar.style.cssText =
  'position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:9999;background:#111;color:#fff;padding:6px 14px;border-radius:999px;font:12px system-ui;box-shadow:0 4px 16px #0006;display:flex;gap:12px';
const link = (label: string, next: Record<string, string>) => {
  const url = new URLSearchParams(location.search);
  for (const [key, value] of Object.entries(next)) url.set(key, value);
  return `<a style="color:#9cf" href="?${url}">${label}</a>`;
};
bar.innerHTML = `<b>PROTOTYPE · Terminal title A: raw</b>${link('en', { lang: 'en' })}${link('中文', { lang: 'zh-CN' })}${link('light', { theme: 'light' })}${link('dark', { theme: 'dark' })}${link('strings on', { strings: '1' })}${link('off', { strings: '0' })}`;
document.body.append(bar);

if (params.get('strings') === '1') {
  const { t } = localize(language);
  const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const rows = [...residentPanels, ...ephemeralPanels]
    .map(
      item =>
        `<tr><td>${escape(sessionTitle(t, item))}</td><td>${escape(agentPanelTitle(t, item))}</td><td>${escape(t('locatedPanel', { title: sessionTitle(t, item) }))}</td></tr>`,
    )
    .join('');
  const table = document.createElement('div');
  table.style.cssText =
    'position:fixed;top:48px;right:16px;bottom:72px;max-width:1100px;overflow:auto;z-index:9998;background:#fff;color:#111;border:2px solid #111;border-radius:8px;padding:10px;font:12px Menlo,monospace;box-shadow:0 8px 32px #0005';
  table.innerHTML = `<b style="font-family:system-ui">PROTOTYPE · strings per panel (title / hint+aria / located toast)</b><table cellpadding="4" style="border-collapse:collapse;margin-top:6px">${rows}</table>`;
  document.body.append(table);
}
