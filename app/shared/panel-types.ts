import { z } from 'zod';
import { DispatchMethod } from './dispatch-method';

export interface DispatchDeclaration {
  buildSkillInvocation(skill: string, args: string): string;
  initialInstructionOption?: string | undefined;
  methods: { new: readonly DispatchMethod[]; existing: readonly DispatchMethod[] };
}

interface PanelTypeDefinition {
  name: string;
  defaultCommand: string;
  parseTitle(raw: string): string | undefined;
  reportsStatus?: true;
  dispatch?: DispatchDeclaration;
}

const submitOrFillAnywhere = {
  new: [DispatchMethod.submit, DispatchMethod.fill],
  existing: [DispatchMethod.submit, DispatchMethod.fill],
} as const;

const claudeDefinition = {
  name: 'Claude Code',
  defaultCommand: 'claude',
  parseTitle: raw => {
    const title = raw.trim().replace(/^[✳◐◑\s]+|[✳◐◑\s]+$/gu, '');
    return !title || title === 'Claude Code' ? undefined : title;
  },
  reportsStatus: true,
  dispatch: {
    buildSkillInvocation: (skill, args) => `/${skill} ${args}`,
    methods: submitOrFillAnywhere,
  },
} as const satisfies PanelTypeDefinition;

const codexDefinition = {
  name: 'Codex',
  defaultCommand: 'codex',
  parseTitle: raw => {
    const title = raw.trim().replace(/^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏\s]+|[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏\s]+$/gu, '');
    const parts = ` ${title} `.split(/(?<= )\|(?= )/u);
    if (parts.length === 1 && !title.includes('|')) return undefined;
    if (parts.length === 2 && parts.every(part => part.trim())) return parts[0].trim();
    return title;
  },
  reportsStatus: true,
  dispatch: {
    buildSkillInvocation: (skill, args) => `$${skill} ${args}`,
    methods: submitOrFillAnywhere,
  },
} as const satisfies PanelTypeDefinition;

const piDefinition = {
  name: 'pi',
  defaultCommand: 'pi',
  parseTitle: raw => {
    const title = raw.trim();
    if (title.startsWith('π - ')) {
      const parts = ` ${title.slice(4)} `.split(/(?<= )-(?= )/u);
      if (parts.every(part => part.trim())) {
        if (parts.length === 1) return undefined;
        if (parts.length === 2) return parts[0].trim();
      }
    }
    return title || undefined;
  },
  reportsStatus: true,
  dispatch: {
    buildSkillInvocation: (skill, args) => `/skill:${skill} ${args}`,
    methods: submitOrFillAnywhere,
  },
} as const satisfies PanelTypeDefinition;

const openCodeDefinition = {
  name: 'OpenCode',
  defaultCommand: 'opencode',
  parseTitle: raw => {
    const title = raw.trim();
    const prefixed = /^OC \|(?: |$)/u.exec(title);
    const stripped = prefixed ? title.slice(prefixed[0].length).trim() : title;
    return !stripped || (!prefixed && stripped === 'OpenCode') ? undefined : stripped;
  },
  reportsStatus: true,
  dispatch: {
    buildSkillInvocation: (skill, args) => `@${skill} ${args}`,
    initialInstructionOption: '--prompt',
    methods: submitOrFillAnywhere,
  },
} as const satisfies PanelTypeDefinition;

const copilotDefinition = {
  name: 'GitHub Copilot',
  defaultCommand: 'copilot',
  parseTitle: raw => {
    const suffix = ' - GitHub Copilot';
    const title = raw.trim();
    return title.endsWith(suffix) ? title.slice(0, -suffix.length).trim() || undefined : undefined;
  },
  reportsStatus: true,
  dispatch: {
    buildSkillInvocation: (skill, args) => `/${skill} ${args}`,
    initialInstructionOption: '-i',
    methods: { new: [DispatchMethod.submit], existing: [DispatchMethod.submit, DispatchMethod.fill] },
  },
} as const satisfies PanelTypeDefinition;

const antigravityDefinition = {
  name: 'Antigravity',
  defaultCommand: 'agy',
  parseTitle: () => undefined,
  reportsStatus: true,
  dispatch: {
    buildSkillInvocation: (skill, args) => `/${skill} ${args}`,
    initialInstructionOption: '-i',
    methods: { new: [DispatchMethod.submit], existing: [DispatchMethod.submit, DispatchMethod.fill] },
  },
} as const satisfies PanelTypeDefinition;

const terminalDefinition = {
  name: 'Terminal',
  defaultCommand: 'zsh',
  parseTitle: raw => raw.trim() || undefined,
} as const satisfies PanelTypeDefinition;

export const panelTypeDefinitions = {
  claude: claudeDefinition,
  codex: codexDefinition,
  pi: piDefinition,
  opencode: openCodeDefinition,
  copilot: copilotDefinition,
  antigravity: antigravityDefinition,
  terminal: terminalDefinition,
};
type Definitions = typeof panelTypeDefinitions;

export type PanelType = keyof Definitions;
export type StatusReportingType = {
  [Type in PanelType]: Definitions[Type] extends { reportsStatus: true } ? Type : never;
}[PanelType];
export type DispatchableType = {
  [Type in PanelType]: Definitions[Type] extends { dispatch: DispatchDeclaration } ? Type : never;
}[PanelType];

const isPanelType = (key: string): key is PanelType => Object.hasOwn(panelTypeDefinitions, key);
export const panelTypes = Object.keys(panelTypeDefinitions).filter(isPanelType);
export const panelTypeSchema = z.enum(panelTypes);
export const PanelType = panelTypeSchema.enum;

export const isDispatchableType = (type: PanelType): type is DispatchableType =>
  'dispatch' in panelTypeDefinitions[type];
export const dispatchableTypes = panelTypes.filter(isDispatchableType);
export const dispatchableTypeSchema = z.enum(dispatchableTypes);
export const DispatchableType = dispatchableTypeSchema.enum;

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
  const option = definition.dispatch?.initialInstructionOption;
  if (option === undefined) return [...configuredArgs, initialInstruction];
  return insertArgumentsBeforeOptionsEnd(configuredArgs, [option, initialInstruction]);
};

export const buildPanelTypeRecord = <T>(buildValue: (type: PanelType) => T) =>
  z.record(panelTypeSchema, z.custom<T>()).parse(Object.fromEntries(panelTypes.map(type => [type, buildValue(type)])));
