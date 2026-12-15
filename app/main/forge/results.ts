import { directActionSchema, itemNumberSchema, itemNumbersSchema, listQuerySchema } from '../../shared/forge/forge';
import type {
  DirectAction,
  DirectActionResult,
  ForgeFailure,
  IssueDetailResult,
  IssuePage,
  IssuesByNumber,
  ListQuery,
  PullRequestDetailResult,
  PullRequestPage,
  PullRequestsByNumber,
  RepositoryReference,
} from '../../shared/forge/forge';
import { forges } from './forges';
import { ForgeError, type Forge } from './forge';

async function fromForge<T, F extends Record<string, unknown>>(
  repository: RepositoryReference,
  call: (forge: Forge) => Promise<T>,
  onFailure: (forge: Forge, error: ForgeError, repository: RepositoryReference) => Promise<F>,
): Promise<({ ok: true } & T) | ({ ok: false; failure: ForgeFailure } & F)> {
  const forge = forges[repository.forge];
  try {
    return { ok: true, ...(await call(forge)) };
  } catch (error) {
    if (!(error instanceof ForgeError)) throw error;
    return { ok: false, failure: error.failure(forge), ...(await onFailure(forge, error, repository)) };
  }
}

const accountWhenInaccessible = async (forge: Forge, error: ForgeError, repository: RepositoryReference) => ({
  account: error.kind === 'inaccessible' ? await forge.account(repository.host).catch(() => null) : null,
});
const nothingMore = async () => ({});

export async function issuePage(repository: RepositoryReference, query: ListQuery): Promise<IssuePage> {
  const asked = listQuerySchema.parse(query);
  return fromForge(repository, forge => forge.issues(repository, asked), accountWhenInaccessible);
}

export async function pullRequestPage(repository: RepositoryReference, query: ListQuery): Promise<PullRequestPage> {
  const asked = listQuerySchema.parse(query);
  return fromForge(repository, forge => forge.pullRequests(repository, asked), accountWhenInaccessible);
}

function itemsByNumber<Item>(
  repository: RepositoryReference,
  numbers: number[],
  read: (forge: Forge, repository: RepositoryReference, numbers: number[]) => Promise<Item[]>,
) {
  const asked = itemNumbersSchema.parse(numbers);
  return fromForge(
    repository,
    async forge => ({ items: await read(forge, repository, asked) }),
    accountWhenInaccessible,
  );
}

export function issuesByNumber(repository: RepositoryReference, numbers: number[]): Promise<IssuesByNumber> {
  return itemsByNumber(repository, numbers, (forge, repository, asked) => forge.issuesByNumber(repository, asked));
}

export function pullRequestsByNumber(
  repository: RepositoryReference,
  numbers: number[],
): Promise<PullRequestsByNumber> {
  return itemsByNumber(repository, numbers, (forge, repository, asked) =>
    forge.pullRequestsByNumber(repository, asked),
  );
}

export async function issueDetail(repository: RepositoryReference, number: number): Promise<IssueDetailResult> {
  const asked = itemNumberSchema.parse(number);
  return fromForge(repository, async forge => ({ issue: await forge.issue(repository, asked) }), nothingMore);
}

export async function pullRequestDetail(
  repository: RepositoryReference,
  number: number,
): Promise<PullRequestDetailResult> {
  const asked = itemNumberSchema.parse(number);
  return fromForge(
    repository,
    async forge => ({ pullRequest: await forge.pullRequest(repository, asked) }),
    nothingMore,
  );
}

export async function directAction(repository: RepositoryReference, action: DirectAction): Promise<DirectActionResult> {
  const asked = directActionSchema.parse(action);
  return fromForge(repository, async forge => ({ detail: await forge.act(repository, asked) }), nothingMore);
}
