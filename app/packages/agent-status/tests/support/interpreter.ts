import type { Payload, StatusAdapter } from '../../main';
import type { ProcessingState } from '../../contract';

export function observe(adapter: StatusAdapter, defaults: Payload = {}) {
  const interpreter = adapter.createInterpreter();
  let state: ProcessingState | undefined;
  const accept = (payload: Payload) => {
    const outcome = interpreter.interpretFact({ ...defaults, ...payload });
    if (outcome === 'error') interpreter.clearOutcomeState();
    if (outcome !== 'keep' && outcome !== 'discard') state = outcome;
    return state;
  };
  return Object.assign(accept, { session: () => interpreter.findSessionId() });
}
