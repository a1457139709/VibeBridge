import { panelTypeDefinitions, type PanelType, type PanelTypeDefinition } from './panel-types';

export type LaunchCommand = {
  command: string;
  args: string[];
};

export const insertArgumentsBeforeOptionsEnd = (args: string[], insertedArgs: string[]) => {
  const endIndex = args.includes('--') ? args.indexOf('--') : args.length;
  return [...args.slice(0, endIndex), ...insertedArgs, ...args.slice(endIndex)];
};

export const buildLaunchArguments = (
  type: PanelType,
  configuredArgs: string[],
  initialInstruction: string | undefined,
) => {
  if (initialInstruction === undefined) return configuredArgs;
  const definition: PanelTypeDefinition = panelTypeDefinitions[type];
  const option = definition.initialInstructionOption;
  if (option === undefined) return [...configuredArgs, initialInstruction];
  return insertArgumentsBeforeOptionsEnd(configuredArgs, [option, initialInstruction]);
};
