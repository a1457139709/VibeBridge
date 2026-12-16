import { message, nestedMessage } from '../../shared/messages';
import { errorMessage } from '../../shared/caught-error';
import type {
  DirectAction,
  DirectActionResult,
  ForgeDescription,
  ForgeFailure,
  ForgeId,
  IssueDetailResult,
  IssuePage,
  IssuesByNumber,
  ListQuery,
  PullRequestDetailResult,
  PullRequestPage,
  PullRequestsByNumber,
  RepositoryChoices,
  RepositoryReference,
} from '../../shared/forge/forge';
import type { Forge } from './forge';
import { ForgeError } from './github/client';
import { defaultForge, type Forges } from './forges';

type Folded<T, F> = Promise<({ ok: true } & T) | ({ ok: false; failure: ForgeFailure } & F)>;

const failureOf = (forge: Forge, error: unknown): ForgeFailure =>
  error instanceof ForgeError
    ? error.failure(forge)
    : { kind: 'transient', detail: errorMessage(error), forge: forge.description.forge };

export class ForgeAccess {
  constructor(private forges: Forges) {}

  private async folded<T, F extends Record<string, unknown>>(
    forge: Forge,
    call: () => Promise<T>,
    failureFields: (error: unknown) => F,
  ): Folded<T, F> {
    try {
      return { ok: true, ...(await call()) };
    } catch (error) {
      return { ok: false, failure: failureOf(forge, error), ...failureFields(error) };
    }
  }

  private call<T>(repository: RepositoryReference, call: (forge: Forge) => Promise<T>) {
    const forge = this.forges[repository.forge];
    return this.folded(
      forge,
      () => call(forge),
      () => ({}),
    );
  }

  private callWithAccount<T>(repository: RepositoryReference, call: (forge: Forge) => Promise<T>) {
    const forge = this.forges[repository.forge];
    return this.folded(
      forge,
      () => call(forge),
      error => ({ account: error instanceof ForgeError ? error.account : null }),
    );
  }

  issuePage(repository: RepositoryReference, query: ListQuery): Promise<IssuePage> {
    return this.callWithAccount(repository, forge => forge.issues(repository, query));
  }

  pullRequestPage(repository: RepositoryReference, query: ListQuery): Promise<PullRequestPage> {
    return this.callWithAccount(repository, forge => forge.pullRequests(repository, query));
  }

  issuesByNumber(repository: RepositoryReference, numbers: number[]): Promise<IssuesByNumber> {
    return this.callWithAccount(repository, async forge => ({
      items: await forge.issuesByNumber(repository, numbers),
    }));
  }

  pullRequestsByNumber(repository: RepositoryReference, numbers: number[]): Promise<PullRequestsByNumber> {
    return this.callWithAccount(repository, async forge => ({
      items: await forge.pullRequestsByNumber(repository, numbers),
    }));
  }

  issueDetail(repository: RepositoryReference, number: number): Promise<IssueDetailResult> {
    return this.call(repository, async forge => ({ issue: await forge.issue(repository, number) }));
  }

  pullRequestDetail(repository: RepositoryReference, number: number): Promise<PullRequestDetailResult> {
    return this.call(repository, async forge => ({ pullRequest: await forge.pullRequest(repository, number) }));
  }

  directAction(repository: RepositoryReference, action: DirectAction): Promise<DirectActionResult> {
    return this.call(repository, async forge => ({ detail: await forge.act(repository, action) }));
  }

  describe(forgeId: ForgeId): ForgeDescription {
    return this.forges[forgeId].description;
  }

  issueUrl(repository: RepositoryReference, number: number) {
    return this.forges[repository.forge].issueUrl(repository, number);
  }

  currentRepository(repository: RepositoryReference): RepositoryReference {
    return this.forges[repository.forge].currentRepository(repository);
  }

  repositoryChoices(bound: RepositoryReference | null, originUrl: string | null): Promise<RepositoryChoices> {
    const forge = this.forges[bound?.forge ?? defaultForge];
    return this.folded(
      forge,
      async () => ({
        forge: forge.description.forge,
        ...(await forge.repositoryChoices(bound?.host ?? forge.defaultHost, originUrl)),
      }),
      () => ({}),
    );
  }

  async listedRepository(repository: RepositoryReference): Promise<RepositoryReference> {
    const forge = this.forges[repository.forge];
    let listed;
    try {
      listed = await forge.listedRepository(repository);
    } catch (error) {
      if (error instanceof ForgeError)
        throw new Error(
          message('bindListFailed', {
            reason: nestedMessage(error.detail || message('forgeNotInstalled', { cli: forge.description.forge.cli })),
          }),
        );
      throw error;
    }
    if (!listed) throw new Error(message('repositoryNotListed'));
    return listed;
  }
}
