export type SettingsCategory = 'general' | 'launchCommands' | 'workflows' | 'appearance' | 'shortcuts';

export interface FieldProblem {
  field: string;
  code: 'required' | 'invalid' | 'conflict';
  message: string;
}

export interface SettingsProblem extends FieldProblem {
  category: SettingsCategory;
}
