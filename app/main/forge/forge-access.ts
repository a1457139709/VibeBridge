import { message, nestedMessage } from '../../shared/messages';
import { errorMessage } from '../../shared/caught-error';
import type {
  DirectAction,
  DirectActionResult,
  ForgeCapabilities,
  ForgeFailure,
  ForgeId,
  ForgePresentation,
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
import { ForgeError, type Forge } from './forge';
import { originUrl } from './origin';
import { defaultForge } from './forges';

type Folded<T, F> = Promise<({ ok: true } & T) | ({ ok: false; failure: ForgeFailure } & F)>;

const failureOf = (forge: Forge, error: unknown): ForgeFailure =>
  error instanceof ForgeError
    ? error.failure(forge)
    : { kind: 'transient', detail: errorMessage(error), forge: forge.presentation };

export class ForgeAccess {
  constructor(private forges: Record<ForgeId, Forge>) {}

  private async folded<T, F extends Record<string, unknown>>(
    forge: Forge,
    call: () => Promise<T>,
    failureFields: (failure: ForgeFailure) => Promise<F>,
  ): Folded<T, F> {
    try {
      return { ok: true, ...(await call()) };
    } catch (error) {
      return this.failed(forge, error, failureFields);
    }
  }

  private async failed<F extends Record<string, unknown>>(
    forge: Forge,
    error: unknown,
    failureFields: (failure: ForgeFailure) => Promise<F>,
  ): Promise<{ ok: false; failure: ForgeFailure } & F> {
    const failure = failureOf(forge, error);
    try {
      return { ok: false, failure, ...(await failureFields(failure)) };
    } catch (followUpError) {
      return this.failed(forge, followUpError, failureFields);
    }
  }

  private call<T>(repository: RepositoryReference, call: (forge: Forge) => Promise<T>) {
    const forge = this.forges[repository.forge];
    return this.folded(
      forge,
      () => call(forge),
      async () => ({}),
    );
  }

  private callWithAccount<T>(repository: RepositoryReference, call: (forge: Forge) => Promise<T>) {
    const forge = this.forges[repository.forge];
    return this.folded(
      forge,
      () => call(forge),
      async failure => ({
        account: failure.kind === 'inaccessible' ? await this.accountIfKnown(forge, repository.host) : null,
      }),
    );
  }

  private async accountIfKnown(forge: Forge, host: string) {
    try {
      return await forge.account(host);
    } catch (error) {
      if (error instanceof ForgeError) return null;
      throw error;
    }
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

  presentation(forgeId: ForgeId): { forge: ForgePresentation; capabilities: ForgeCapabilities } {
    const { presentation, capabilities } = this.forges[forgeId];
    return { forge: presentation, capabilities };
  }

  issueUrl(repository: RepositoryReference, number: number) {
    return this.forges[repository.forge].issueUrl(repository, number);
  }

  currentRepository(repository: RepositoryReference): RepositoryReference {
    return { ...repository, path: this.forges[repository.forge].currentPath(repository) };
  }

  repositoryChoices(bound: RepositoryReference | null, directory: string): Promise<RepositoryChoices> {
    const forge = this.forges[bound?.forge ?? defaultForge];
    const host = bound?.host ?? forge.defaultHost;
    return this.folded(
      forge,
      async () => {
        const [account, listed, remoteUrl] = await Promise.all([
          forge.account(host),
          forge.repositories(host),
          originUrl(directory),
        ]);
        const repositories = listed.map(({ id, path }): RepositoryReference => ({
          forge: forge.id,
          host,
          id,
          path,
        }));
        const originPath = remoteUrl === null ? null : forge.remotePath(host, remoteUrl);
        const offered =
          originPath === null
            ? null
            : forge.matchListedPath(
                originPath,
                listed.map(item => item.path),
              );
        return {
          forge: forge.presentation,
          account,
          repositories,
          origin: repositories.find(item => item.path === offered) ?? null,
        };
      },
      async () => ({}),
    );
  }

  async listedRepository({ forge: forgeId, host, id }: RepositoryReference): Promise<RepositoryReference> {
    const forge = this.forges[forgeId];
    let listed;
    try {
      listed = await forge.repositories(host);
    } catch (error) {
      if (error instanceof ForgeError)
        throw new Error(
          message('bindListFailed', {
            reason: nestedMessage(error.detail || message('forgeNotInstalled', { cli: forge.presentation.cli })),
          }),
        );
      throw error;
    }
    const found = listed.find(item => item.id === id);
    if (!found) throw new Error(message('repositoryNotListed'));
    return { forge: forgeId, host, id: found.id, path: found.path };
  }
}
