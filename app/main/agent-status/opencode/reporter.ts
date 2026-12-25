import { createOrderedSender, readReportingContext } from '../reporter';

type Payload = Record<string, unknown>;
type CurrentSessionID = string | null;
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
const forwardedEventTypes = [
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

const pollIntervalMs = 250;
const continuedSessionPlaceholder = 'dummy';
const globalSessionID = 'global';

const isSessionRoute = (route: Route): route is { type: 'session'; sessionID: string } => route.type === 'session';

function findRoutedSessionId(
  route: Route,
  reportedSessionId: CurrentSessionID | undefined,
): CurrentSessionID | undefined {
  if (route.type === 'home') return null;
  if (!isSessionRoute(route)) return reportedSessionId;
  return route.sessionID === continuedSessionPlaceholder ? null : route.sessionID;
}

async function syncUnknownAncestors(data: Context['data'], sessionID: string) {
  let next: string | undefined = sessionID;
  while (next !== undefined && !data.session.get(next)) {
    await data.session.sync(next);
    next = data.session.get(next)?.parentID;
  }
}

function toNativeFact({ type, data }: OpenCodeEvent): Payload {
  switch (type) {
    case 'permission.asked':
      return { sessionID: data.sessionID, waitID: data.id };
    case 'permission.replied':
      return { sessionID: data.sessionID, waitID: data.requestID };
    case 'form.created': {
      const form = data.form;
      return typeof form === 'object' && form !== null
        ? { sessionID: Reflect.get(form, 'sessionID'), waitID: Reflect.get(form, 'id') }
        : {};
    }
    case 'form.replied':
    case 'form.cancelled':
      return { sessionID: data.sessionID, waitID: data.id };
    case 'session.execution.interrupted':
      return { sessionID: data.sessionID, reason: data.reason };
    default:
      return { sessionID: data.sessionID };
  }
}

function hasRunningJob(data: Context['data'], rootSessionID: string) {
  const jobs = typeof data.job?.list === 'function' ? data.job.list(rootSessionID) : undefined;
  return (
    Array.isArray(jobs) &&
    jobs.some(job => typeof job === 'object' && job !== null && Reflect.get(job, 'status') === 'running')
  );
}

function hasRunningSpawnedTask(data: Context['data'], sessionID: CurrentSessionID | undefined) {
  if (!sessionID) return false;
  const root = data.session.root(sessionID);
  return (
    data.session.family(root).some(member => member !== root && data.session.status(member) === 'running') ||
    hasRunningJob(data, root)
  );
}

function setup(context: Context) {
  const reportingContext = readReportingContext('opencode');
  if (!reportingContext) return;
  const sendPayload = createOrderedSender(reportingContext);
  let reportedSessionId: CurrentSessionID | undefined;
  let reportedStatus: 'idle' | 'running' | undefined;
  const readCurrentSession = () => {
    const routedSessionId = findRoutedSessionId(context.ui.router.current(), reportedSessionId);
    const sessionId =
      typeof routedSessionId === 'string' ? context.data.session.root(routedSessionId) : routedSessionId;
    return { sessionId, status: typeof sessionId === 'string' ? context.data.session.status(sessionId) : undefined };
  };
  const reportCurrentSession = ({ sessionId, status }: ReturnType<typeof readCurrentSession>) => {
    reportedSessionId = sessionId;
    reportedStatus = status;
    sendPayload({ type: 'session.current', currentSessionID: sessionId, status });
  };
  const followCurrentSession = () => {
    const current = readCurrentSession();
    if (current.sessionId === undefined) return;
    if (current.sessionId !== reportedSessionId || current.status !== reportedStatus) reportCurrentSession(current);
  };
  const isInFamily = (sessionID: string, root: string) =>
    sessionID === root || context.data.session.family(root).includes(sessionID);
  const filterCurrentSessionFact = (fact: Payload): Payload | Promise<Payload | undefined> | undefined => {
    const { sessionID, currentSessionID: root } = fact;
    if (typeof sessionID !== 'string') return fact;
    if (typeof root !== 'string' || sessionID === globalSessionID) return undefined;
    if (isInFamily(sessionID, root)) return fact;
    if (context.data.session.get(sessionID)) return undefined;
    return syncUnknownAncestors(context.data, sessionID).then(
      () => (isInFamily(sessionID, root) ? fact : undefined),
      () => undefined,
    );
  };
  const forwardEvent = (event: OpenCodeEvent) => {
    let fact: Payload | Promise<Payload | undefined> | undefined;
    try {
      const current = readCurrentSession();
      if (current.sessionId !== undefined && current.sessionId !== reportedSessionId) reportCurrentSession(current);
      reportedStatus = current.status;
      fact = filterCurrentSessionFact({
        type: event.type,
        ...toNativeFact(event),
        currentSessionID: reportedSessionId,
        hasRunningSpawnedTask: hasRunningSpawnedTask(context.data, reportedSessionId),
      });
    } catch {
      fact = { observation: 'lost' };
    }
    if (fact) sendPayload(fact);
  };
  const pollCurrentSession = () => {
    try {
      followCurrentSession();
    } catch {
      sendPayload({ observation: 'lost' });
    }
  };
  const unsubscribes = forwardedEventTypes.map(type => context.data.on(type, forwardEvent));
  pollCurrentSession();
  const pollTimer = setInterval(pollCurrentSession, pollIntervalMs);
  return () => {
    clearInterval(pollTimer);
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}

export default { id: 'vibebridge.status', setup };
