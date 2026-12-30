interface ListedCommand {
  key: string;
  workflowName: string;
  options: { key: string }[];
}

export interface DispatchMenuState<C extends ListedCommand> {
  commands: C[];
  lastDispatchPanelOptionKeysByCommand: ReadonlyMap<string, string>;
  expandedCommandKey: string | undefined;
  optionCursor: number | undefined;
}

type MenuCommand<C extends ListedCommand> = C & { workflowHeading: C['workflowName'] | undefined };

interface DispatchMenuModel<C extends ListedCommand> {
  commands: MenuCommand<C>[];
  expandedCommand: MenuCommand<C> | undefined;
  options: C['options'];
  lastDispatchPanelOptionIndex: number | undefined;
  optionCursor: number;
  cursorOption: C['options'][number] | undefined;
}

const addWorkflowHeadings = <C extends ListedCommand>(commands: C[]): MenuCommand<C>[] => {
  const workflowNames = commands.map(command => command.workflowName);
  const headed = new Set(workflowNames).size > 1;
  return commands.map((command, index) => ({
    ...command,
    workflowHeading: headed && workflowNames.indexOf(command.workflowName) === index ? command.workflowName : undefined,
  }));
};

export function presentDispatchMenu<C extends ListedCommand>(state: DispatchMenuState<C>): DispatchMenuModel<C> {
  const commands = addWorkflowHeadings(state.commands);
  const expandedCommand = commands.find(command => command.key === state.expandedCommandKey);
  const options: C['options'] = expandedCommand?.options ?? [];
  const lastDispatchPanelOptionKey =
    expandedCommand && state.lastDispatchPanelOptionKeysByCommand.get(expandedCommand.key);
  const matchedIndex = options.findIndex(option => option.key === lastDispatchPanelOptionKey);
  const lastDispatchPanelOptionIndex = matchedIndex === -1 ? undefined : matchedIndex;
  const optionCursor = state.optionCursor ?? lastDispatchPanelOptionIndex ?? 0;
  return {
    commands,
    expandedCommand,
    options,
    lastDispatchPanelOptionIndex,
    optionCursor,
    cursorOption: options[optionCursor],
  };
}
