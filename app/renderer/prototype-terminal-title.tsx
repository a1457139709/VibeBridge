import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { requireValue } from './common/required';
import '@xterm/xterm/css/xterm.css';
import './style.css';
import './panels/agent-panel.css';
import './common/processing-status.css';
import './workspace/panel-tray.css';
import './workspace/workspace-dock.css';
import './projects/project-navigation.css';
import { Localization, useLocalization } from './common/Localization';
import { HoverHints } from './common/HoverHints';
import { Notices } from './common/Notices';
import { ProcessingStatusIcon } from './common/ProcessingStatusIcon';
import { panelTypeIcons } from './common/panel-type-icons';
import { PanelTray } from './workspace/PanelTray';
import { LayoutThumbnail } from './workspace/LayoutThumbnail';
import { agentPanelTitle, sessionTitle } from './panels/panel-title';
import { panelTypeDefinitions, type PanelType } from '../shared/panel-types';
import { arrange, type Language, type PanelView, type Run } from '../shared/model';
import type { ProcessingState } from '../shared/processing-status';

const longTitle =
  'red@Mac-Studio-of-Red: running tests for VibeBridge with --watch --reporter=verbose --filter terminal-title-distilled ok';
const fixture: { id: string; type: PanelType; raw?: string; status?: ProcessingState; ephemeral?: true }[] = [
  { id: 'a1', type: 'claude', raw: 'Fix login race in session restore', status: 'busy' },
  { id: 'a2', type: 'codex', status: 'needs-input' },
  { id: 't1', type: 'terminal', raw: 'red@Mac: ~/Project/VibeBridge' },
  { id: 't2', type: 'terminal', raw: 'red@Mac: ~/Project/VibeBridge/app/renderer/workspace' },
  { id: 't3', type: 'terminal', raw: 'vim README.md' },
  { id: 't4', type: 'terminal', raw: 'npm run dev' },
  { id: 't5', type: 'terminal', raw: 'zsh', ephemeral: true },
  { id: 't6', type: 'terminal', raw: '~/Project/VibeBridge', ephemeral: true },
  { id: 't7', type: 'terminal', raw: longTitle.slice(0, 120), ephemeral: true },
  { id: 't8', type: 'terminal', ephemeral: true },
  { id: 't9', type: 'terminal', ephemeral: true },
  { id: 'a3', type: 'pi', status: 'done', ephemeral: true },
];
const panels: (PanelView & { raw?: string | undefined; ephemeral?: true | undefined })[] = fixture.map(item => {
  const title =
    item.raw === undefined
      ? undefined
      : item.type === 'terminal'
        ? panelTypeDefinitions.terminal.title(item.raw)
        : item.raw;
  const run: Run = { id: `run-${item.id}`, projectId: 'p', panelId: item.id, state: 'running' };
  if (title) run.title = title;
  return {
    id: item.id,
    type: item.type,
    status: item.status,
    raw: item.raw,
    ephemeral: item.ephemeral,
    run,
  };
});
const resident = panels.filter(panel => !panel.ephemeral);
const ephemeral = panels.filter(panel => panel.ephemeral);

const section: React.CSSProperties = { margin: '0 0 28px' };
const label: React.CSSProperties = {
  font: '600 11px system-ui',
  textTransform: 'uppercase',
  color: 'var(--muted)',
  margin: '0 0 8px',
};

function TitleTable() {
  const { t } = useLocalization();
  return (
    <table style={{ borderCollapse: 'collapse', fontSize: 12, width: '100%' }}>
      <thead>
        <tr>
          {[
            'panel',
            'raw OSC title',
            'definition.title(raw)',
            'shown (sessionTitle)',
            'hint / aria (agentPanelTitle)',
            'toast (locatedPanel)',
          ].map(h => (
            <th key={h} style={{ textAlign: 'left', padding: 4, borderBottom: '1px solid var(--line)' }}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {panels.map(panel => (
          <tr key={panel.id}>
            <td style={{ padding: 4 }}>
              {panel.id} {panelTypeDefinitions[panel.type].name}
            </td>
            <td style={{ padding: 4, fontFamily: 'monospace', minWidth: 220, maxWidth: 300, overflowWrap: 'anywhere' }}>
              {panel.raw ?? '(none)'}
            </td>
            <td style={{ padding: 4, fontFamily: 'monospace' }}>{String(panel.run?.title)}</td>
            <td style={{ padding: 4 }}>{sessionTitle(t, panel)}</td>
            <td style={{ padding: 4 }}>{agentPanelTitle(t, panel)}</td>
            <td style={{ padding: 4 }}>{t('locatedPanel', { title: sessionTitle(t, panel) })}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Headers() {
  const { t } = useLocalization();
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
      {panels.map((panel, index) => {
        const title = sessionTitle(t, panel);
        return (
          <section
            key={panel.id}
            className={`panel-slot ${panel.type}`}
            style={{ position: 'relative', height: 110, padding: 0 }}
          >
            <div className={`agent-panel ${index === 2 ? 'focused' : ''}`}>
              <header className="panel-header">
                <span className="agent-title" data-hint={title}>
                  <span className="agent-symbols">
                    <ProcessingStatusIcon state={panel.status} focusable />
                    <span className="agent-mark" aria-hidden="true">
                      {panelTypeIcons[panel.type]}
                    </span>
                  </span>
                  <span className="session-title">{title}</span>
                </span>
                <span className="panel-actions">
                  <button>⤢</button>
                  <button>×</button>
                </span>
              </header>
              <pre style={{ margin: 0, padding: 8, fontSize: 11, color: 'var(--muted)', overflow: 'hidden' }}>
                {panel.type === 'terminal' ? `$ ${panel.raw ?? ''}` : '…'}
              </pre>
            </div>
          </section>
        );
      })}
    </div>
  );
}

function Navigation() {
  const { t } = useLocalization();
  const link = (panel: PanelView, current: boolean) => {
    const title = sessionTitle(t, panel);
    const text = panel.status ? t('panelStateTitle', { state: t(panel.status), title }) : title;
    return (
      <button
        key={panel.id}
        data-hint={text}
        aria-label={text}
        className={`panel-link ${panel.type} ${current ? 'selected' : ''}`}
      >
        <span className="agent-symbols">
          <ProcessingStatusIcon state={panel.status} />
          <span className="agent-mark" aria-hidden="true">
            {panelTypeIcons[panel.type]}
          </span>
        </span>
        <span className="session-title">{title}</span>
      </button>
    );
  };
  return (
    <nav className="navigation" style={{ '--navigation-width': '240px', height: 'auto', paddingBlock: 8 }}>
      <section className="project-group">
        <div style={{ padding: '6px 12px', fontWeight: 600 }}>VibeBridge</div>
        <div className="project-panels">{resident.map((panel, index) => link(panel, index === 2))}</div>
        <div className="ephemeral-group">
          <div style={{ padding: '3px 8px', color: 'var(--muted)', fontSize: 12 }}>
            ⌄ {t('ephemeralGroup', { count: ephemeral.length })}
          </div>
          <div className="project-panels">{ephemeral.map(panel => link(panel, false))}</div>
        </div>
      </section>
    </nav>
  );
}

function Page({
  language,
  theme,
  setLanguage,
  setTheme,
}: {
  language: Language;
  theme: string;
  setLanguage(l: Language): void;
  setTheme(t: string): void;
}) {
  const { t } = useLocalization();
  const notices = ['t1', 't2', 't3', 't7', 't8', 'a2'].map((id, index) => {
    const panel = requireValue(
      panels.find(item => item.id === id),
      'a fixture panel',
    );
    return {
      id: index,
      revision: index,
      kind: 'success' as const,
      message: t('locatedPanel', { title: sessionTitle(t, panel) }),
    };
  });
  return (
    <div style={{ padding: 20, maxWidth: 1200, margin: '0 auto', paddingBottom: 80 }}>
      <h1 style={{ fontSize: 18 }}>PROTOTYPE · Terminal title, design B: distilled</h1>
      <p style={{ color: 'var(--muted)', fontSize: 12 }}>
        Hover any title for its real hover hint. Titles come from the real panel-types.ts / panel-title.ts.
      </p>
      <div style={section}>
        <h2 style={label}>Panel headers (Workspace)</h2>
        <Headers />
      </div>
      <div style={{ display: 'flex', gap: 24, alignItems: 'flex-start', ...section }}>
        <div>
          <h2 style={label}>Project navigation</h2>
          <Navigation />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 style={label}>Workspace dock: layout thumbnail + ephemeral panel tray (real components)</h2>
          <div className="workspace-dock" style={{ border: '1px solid var(--line)', background: 'var(--surface)' }}>
            <LayoutThumbnail
              layout={requireValue(arrange(resident.map(panel => panel.id)), 'a layout')}
              residentPanels={resident}
              canvas={null}
              selectedPanelId="t1"
              maximizedPanelId={undefined}
              locate={() => {}}
            />
            <span className="dock-divider" />
            <PanelTray
              ephemeralPanels={ephemeral}
              expandedPanelId="t8"
              landedPanelId={undefined}
              expand={() => {}}
              collapse={() => {}}
            />
          </div>
          <h2 style={{ ...label, marginTop: 20 }}>Located-panel toasts (real Notices)</h2>
          <div className="proto-notices">
            <Notices notices={notices} dismiss={() => {}} />
          </div>
        </div>
      </div>
      <div style={section}>
        <h2 style={label}>All strings</h2>
        <TitleTable />
      </div>
      <HoverHints />
      <div
        style={{
          position: 'fixed',
          bottom: 16,
          left: '50%',
          transform: 'translateX(-50%)',
          background: '#111',
          color: '#fff',
          borderRadius: 999,
          padding: '8px 16px',
          display: 'flex',
          gap: 12,
          boxShadow: '0 4px 16px #0005',
          zIndex: 50,
        }}
      >
        <span>B (distilled)</span>
        <button style={{ color: '#111' }} onClick={() => setLanguage(language === 'en' ? 'zh-CN' : 'en')}>
          {language}
        </button>
        <button style={{ color: '#111' }} onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}>
          {theme}
        </button>
      </div>
    </div>
  );
}

function Prototype() {
  const params = new URLSearchParams(location.search);
  const [language, setLanguageState] = useState<Language>(params.get('lang') === 'zh-CN' ? 'zh-CN' : 'en');
  const [theme, setThemeState] = useState(params.get('theme') === 'dark' ? 'dark' : 'light');
  const update = (key: string, value: string) => {
    params.set(key, value);
    history.replaceState(null, '', `?${params}`);
  };
  return (
    <Localization language={language}>
      <style>{'.proto-notices .notices{position:static;transform:none;align-items:flex-start;width:auto}'}</style>
      <Page
        language={language}
        theme={theme}
        setLanguage={value => (update('lang', value), setLanguageState(value))}
        setTheme={value => (
          update('theme', value),
          (document.documentElement.dataset.theme = value),
          setThemeState(value)
        )}
      />
    </Localization>
  );
}

document.documentElement.dataset.theme =
  new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light';
createRoot(requireValue(document.getElementById('root'), 'the #root element')).render(<Prototype />);
