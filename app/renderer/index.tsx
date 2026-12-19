import { createRoot } from 'react-dom/client';
import { App } from './Workbench';
import { requireValue } from '../packages/kit/require-value';
import '@xterm/xterm/css/xterm.css';
import './style.css';
import '../packages/workspace/panel-slot.css';
import '../packages/workspace/terminal.css';
import '../packages/agent-status/processing-status.css';
import '../packages/workspace/project-summary.css';
import '../packages/workspace/panel-tray.css';
import '../packages/workspace/workspace-dock.css';
import '../packages/projects/project-navigation.css';

createRoot(requireValue(document.getElementById('root'), 'the #root element')).render(<App />);
