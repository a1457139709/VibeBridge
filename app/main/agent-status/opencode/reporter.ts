import { report, reportingContext } from '../reporter';

type Payload = Record<string, unknown>;
type Route = { type: 'home' } | { type: 'session'; sessionID: string } | { type: string };
interface OpenCodeEvent {
  type: string;
  data: Record<string, unknown>;
}
interface Context {
  data: {
    on(type: string, handler: (event: OpenCodeEvent) => void): () => void;
    session: {
      get(sessionID: string): { parentID?: string | undefined } | undefined;
      root(sessionID: string): string;
      family(sessionID: string): string[];
      status(sessionID: string): 'idle' | 'running';
      sync(sessionID: string): Promise<void>;
    };
    job?: { list?: (sessionID: string) => unknown };
  };
  ui: { router: { current(): Route } };
}
interface Delivery {
  pending: Promise<void>;
  lost: boolean;
}

const key = Symbol.for('vibebridge.opencode.status.delivery');
function processDeliveries(): Map<string, Delivery> {
  const kept: unknown = Reflect.get(globalThis, key);
  if (kept instanceof Map) return kept;
  const deliveries = new Map<string, Delivery>();
  Reflect.set(globalThis, key, deliveries);
  return deliveries;
}

const forwarded = [
  'session.execution.started',
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted',
  'permission.asked',
  'permission.replied',
  'form.created',
  'form.replied',
  'form.cancelled',
];

const pollInterval = 250;
const continuedSessionPlaceholder = 'dummy';
const unscopedSession = 'global';

const isSessionRoute = (route: Route): route is { type: 'session'; sessionID: string } => route.type === 'session';

function routedSession(route: Route, shown: string | null | undefined): string | null | undefined {
  if (route.type === 'home') return null;
  if (!isSessionRoute(route)) return shown;
  return route.sessionID === continuedSessionPlaceholder ? null : route.sessionID;
}

async function loadLineage(data: Context['data'], sessionID: string) {
  let next: string | undefined = sessionID;
  while (next !== undefined && !data.session.get(next)) {
    await data.session.sync(next);
    next = data.session.get(next)?.parentID;
  }
}

function nativeFact({ type, data }: OpenCodeEvent): Payload {
  switch (type) {
    case 'permission.asked':
      return { sessionID: data.sessionID, requestID: data.id };
    case 'permission.replied':
      return { sessionID: data.sessionID, requestID: data.requestID };
    case 'form.created': {
      const form = data.form;
      return typeof form === 'object' && form !== null
        ? { sessionID: Reflect.get(form, 'sessionID'), formID: Reflect.get(form, 'id') }
        : {};
    }
    case 'form.replied':
    case 'form.cancelled':
      return { sessionID: data.sessionID, formID: data.id };
    case 'session.execution.interrupted':
      return { sessionID: data.sessionID, reason: data.reason };
    default:
      return { sessionID: data.sessionID };
  }
}

function jobRunning(data: Context['data'], rootSessionID: string) {
  const jobs = typeof data.job?.list === 'function' ? data.job.list(rootSessionID) : undefined;
  return (
    Array.isArray(jobs) &&
    jobs.some(job => typeof job === 'object' && job !== null && Reflect.get(job, 'status') === 'running')
  );
}

function spawnedTaskRunning(data: Context['data'], sessionID: string | null | undefined) {
  if (!sessionID) return false;
  const root = data.session.root(sessionID);
  return (
    data.session.family(root).some(member => member !== root && data.session.status(member) === 'running') ||
    jobRunning(data, root)
  );
}

function setup(context: Context) {
  const reporting = reportingContext('opencode');
  if (!reporting) return;
  const deliveries = processDeliveries();
  let delivery = deliveries.get(reporting.token);
  if (!delivery) {
    delivery = { pending: Promise.resolve(), lost: false };
    deliveries.set(reporting.token, delivery);
  }
  const source = delivery;
  const send = (queued: Payload | Promise<Payload | undefined>) => {
    source.pending = source.pending
      .then(async () => {
        const payload = await queued;
        if (!payload) return;
        if (source.lost && !(await report(reporting, { observation: 'lost' }))) return;
        source.lost = !(await report(reporting, payload));
      })
      .catch(() => {
        source.lost = true;
      });
  };
  let shown: string | null | undefined;
  let shownStatus: 'idle' | 'running' | undefined;
  const currentSession = () => {
    const routed = routedSession(context.ui.router.current(), shown);
    const session = typeof routed === 'string' ? context.data.session.root(routed) : routed;
    return { session, status: typeof session === 'string' ? context.data.session.status(session) : undefined };
  };
  const reportCurrentSession = ({ session, status }: ReturnType<typeof currentSession>) => {
    shown = session;
    shownStatus = status;
    send({ type: 'session.current', currentSessionID: session, status });
  };
  const followCurrentSession = () => {
    const current = currentSession();
    if (current.session === undefined) return;
    if (current.session !== shown || current.status !== shownStatus) reportCurrentSession(current);
  };
  const inFamily = (sessionID: string, root: string) =>
    sessionID === root || context.data.session.family(root).includes(sessionID);
  const scoped = (fact: Payload): Payload | Promise<Payload | undefined> | undefined => {
    const { sessionID, currentSessionID: root } = fact;
    if (typeof sessionID !== 'string') return fact;
    if (typeof root !== 'string' || sessionID === unscopedSession) return undefined;
    if (inFamily(sessionID, root)) return fact;
    if (context.data.session.get(sessionID)) return undefined;
    return loadLineage(context.data, sessionID).then(
      () => (inFamily(sessionID, root) ? fact : undefined),
      () => undefined,
    );
  };
  const observe = (event: OpenCodeEvent) => {
    let queued: Payload | Promise<Payload | undefined> | undefined;
    try {
      const current = currentSession();
      if (current.session !== undefined && current.session !== shown) reportCurrentSession(current);
      shownStatus = current.status;
      queued = scoped({
        type: event.type,
        ...nativeFact(event),
        currentSessionID: shown,
        spawnedTaskRunning: spawnedTaskRunning(context.data, shown),
      });
    } catch {
      queued = { observation: 'lost' };
    }
    if (queued) send(queued);
  };
  const poll = () => {
    try {
      followCurrentSession();
    } catch {
      send({ observation: 'lost' });
    }
  };
  const unsubscribes = forwarded.map(type => context.data.on(type, observe));
  poll();
  const polling = setInterval(poll, pollInterval);
  return () => {
    clearInterval(polling);
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}

export default { id: 'vibebridge.status', setup };
