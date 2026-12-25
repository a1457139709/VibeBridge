import { request } from 'node:http';

type Payload = Record<string, unknown>;
export interface ReportingContext {
  url: string;
  runId: string;
  agent: string;
  token: string;
}

export function readReportingContext(agent: string): ReportingContext | undefined {
  try {
    const context = JSON.parse(process.env.VIBEBRIDGE_STATUS_CONTEXT ?? '{}');
    const url = new URL(context.url);
    if (
      url.protocol !== 'http:' ||
      url.hostname !== '127.0.0.1' ||
      context.agent !== agent ||
      typeof context.runId !== 'string' ||
      typeof context.token !== 'string'
    )
      return;
    return context;
  } catch {
    return;
  }
}

export function postReport(context: ReportingContext, payload: Payload): Promise<boolean> {
  const body = JSON.stringify({ runId: context.runId, agent: context.agent, token: context.token, payload });
  return new Promise(resolve => {
    const req = request(context.url, { method: 'POST', headers: { 'content-type': 'application/json' } }, response => {
      response.resume();
      response.once('end', () => resolve(response.statusCode === 204));
    });
    const timer = setTimeout(() => req.destroy(), 1500);
    req.once('close', () => {
      clearTimeout(timer);
      resolve(false);
    });
    req.once('error', () => resolve(false));
    req.end(body);
  });
}

interface DeliveryQueue {
  lastDeliveryPromise: Promise<void>;
  lost: boolean;
}

function ensureDeliveryQueuesByToken(agent: string): Map<string, DeliveryQueue> {
  const key = Symbol.for(`vibebridge.${agent}.status.delivery`);
  const existing: unknown = Reflect.get(globalThis, key);
  if (existing instanceof Map) return existing;
  const queuesByToken = new Map<string, DeliveryQueue>();
  Reflect.set(globalThis, key, queuesByToken);
  return queuesByToken;
}

export function createOrderedSender(context: ReportingContext) {
  const queuesByToken = ensureDeliveryQueuesByToken(context.agent);
  const queue = queuesByToken.get(context.token) ?? { lastDeliveryPromise: Promise.resolve(), lost: false };
  queuesByToken.set(context.token, queue);
  return (payload: Payload | Promise<Payload | undefined>) => {
    queue.lastDeliveryPromise = queue.lastDeliveryPromise
      .then(async () => {
        const resolvedPayload = await payload;
        if (!resolvedPayload) return;
        if (queue.lost && !(await postReport(context, { observation: 'lost' }))) return;
        queue.lost = !(await postReport(context, resolvedPayload));
      })
      .catch(() => {
        queue.lost = true;
      });
    return queue.lastDeliveryPromise;
  };
}

async function readAndReportHookInput(context: ReportingContext, selectPayload: (hookInput: Payload) => Payload) {
  let hookInputJson = '',
    hookInputByteCount = 0;
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    hookInputByteCount += Buffer.byteLength(chunk);
    if (hookInputByteCount <= 8 * 1024 * 1024) hookInputJson += chunk;
  }
  if (hookInputByteCount > 8 * 1024 * 1024) {
    await postReport(context, { observation: 'lost' });
    return;
  }
  let payload: Payload;
  try {
    const hookInput = JSON.parse(hookInputJson);
    if (!hookInput || typeof hookInput !== 'object' || Array.isArray(hookInput)) throw new Error('Invalid hook input');
    payload = selectPayload(hookInput);
    if (Buffer.byteLength(JSON.stringify(payload)) > 60 * 1024) throw new Error('Hook identity too large');
  } catch {
    payload = { observation: 'lost' };
  }
  await postReport(context, payload);
}

export function runCommandHookReporter(agent: string, selectPayload: (hookInput: Payload) => Payload) {
  const context = readReportingContext(agent);
  void (context ? readAndReportHookInput(context, selectPayload) : Promise.resolve())
    .catch(() => {})
    .finally(() => process.exit(0));
}
