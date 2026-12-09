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
      status(sessionID: string): 'idle' | 'running';
      root(sessionID: string): string;
      family(sessionID: string): string[];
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

const isSessionRoute = (route: Route): route is { type: 'session'; sessionID: string } => route.type === 'session';

function routedSession(route: Route, shown: string | null | undefined): string | null | undefined {
  if (route.type === 'home') return null;
  return isSessionRoute(route) ? route.sessionID : shown;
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
  const send = (payload: Payload) => {
    source.pending = source.pending
      .then(async () => {
        if (source.lost && !(await report(reporting, { observation: 'lost' }))) return;
        source.lost = !(await report(reporting, payload));
      })
      .catch(() => {
        source.lost = true;
      });
  };
  let shown: string | null | undefined;
  const currentSession = () => {
    const session = routedSession(context.ui.router.current(), shown);
    if (session === undefined || session === shown) return session;
    shown = session;
    send({
      type: 'session.current',
      currentSessionID: session,
      status: session === null ? undefined : context.data.session.status(session),
    });
    return session;
  };
  const observe = (event: OpenCodeEvent) => {
    let payload: Payload;
    try {
      const currentSessionID = currentSession();
      payload = {
        type: event.type,
        ...nativeFact(event),
        currentSessionID,
        spawnedTaskRunning: spawnedTaskRunning(context.data, currentSessionID),
      };
    } catch {
      payload = { observation: 'lost' };
    }
    send(payload);
  };
  const unsubscribes = forwarded.map(type => context.data.on(type, observe));
  try {
    currentSession();
  } catch {
    send({ observation: 'lost' });
  }
  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}

export default { id: 'vibebridge.status', setup };
