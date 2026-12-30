interface ListedCommand {
  key: string;
  workflowTitle: string;
  options: { key: string }[];
}

export interface DispatchMenuState<C extends ListedCommand> {
  commands: C[];
  lastDispatchPanelKeysByCommand: ReadonlyMap<string, string>;
  expandedCommandKey: string | undefined;
  panelCursor: number | undefined;
}

type MenuCommand<C extends ListedCommand> = C & { workflowHeading: C['workflowTitle'] | undefined };

interface DispatchMenuModel<C extends ListedCommand> {
  commands: MenuCommand<C>[];
  expandedCommand: MenuCommand<C> | undefined;
  options: C['options'];
  lastDispatchPanelIndex: number | undefined;
  panelCursor: number;
  cursorOption: C['options'][number] | undefined;
}

const addWorkflowHeadings = <C extends ListedCommand>(commands: C[]): MenuCommand<C>[] => {
  const workflowTitles = commands.map(command => command.workflowTitle);
  const headed = new Set(workflowTitles).size > 1;
  return commands.map((command, index) => ({
    ...command,
    workflowHeading:
      headed && workflowTitles.indexOf(command.workflowTitle) === index ? command.workflowTitle : undefined,
  }));
};

export function presentDispatchMenu<C extends ListedCommand>(state: DispatchMenuState<C>): DispatchMenuModel<C> {
  const commands = addWorkflowHeadings(state.commands);
  const expandedCommand = commands.find(command => command.key === state.expandedCommandKey);
  const options: C['options'] = expandedCommand?.options ?? [];
  const lastDispatchPanelKey = expandedCommand && state.lastDispatchPanelKeysByCommand.get(expandedCommand.key);
  const lastIndex = options.findIndex(option => option.key === lastDispatchPanelKey);
  const lastDispatchPanelIndex = lastIndex === -1 ? undefined : lastIndex;
  const panelCursor = state.panelCursor ?? lastDispatchPanelIndex ?? 0;
  return {
    commands,
    expandedCommand,
    options,
    lastDispatchPanelIndex,
    panelCursor,
    cursorOption: options[panelCursor],
  };
}
