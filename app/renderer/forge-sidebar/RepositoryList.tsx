import { useId, useState, type ReactNode } from 'react';
import { useLocalization } from '../common/Localization';
import { toNestedMessage } from '../../shared/messages';
import {
  toForgeErrorMessage,
  isSameRepository,
  type ForgePresentation,
  type RepositoryReference,
} from '../../packages/forge/domain';
import type { ShownRepositoryChoices } from '../../packages/forge-sidebar/protocol';
import './repository-list.css';

interface Props {
  forge: ForgePresentation;
  choices: ShownRepositoryChoices;
  callFailure: string | null;
  retry(): void;
  boundRepository: RepositoryReference | null;
  selection: RepositoryReference | null;
  pick(repository: RepositoryReference): void;
  disabled?: boolean;
  autoFocus?: boolean;
}

export function RepositoryList({
  forge,
  choices,
  callFailure,
  retry,
  boundRepository,
  selection,
  pick,
  disabled = false,
  autoFocus = false,
}: Props) {
  const { t } = useLocalization();
  const [query, setQuery] = useState('');
  const [highlightedPath, setHighlightedPath] = useState<string>();
  const listId = useId();
  const toOptionId = (path: string) => `${listId}-${path}`;
  const retryButton = (
    <button type="button" autoFocus={autoFocus} onClick={retry}>
      {t('retry')}
    </button>
  );
  if (callFailure)
    return (
      <div className="repository-error">
        <span role="alert">{t('repositoryListFailed', { reason: toNestedMessage(callFailure) })}</span>
        {retryButton}
      </div>
    );
  if (!choices) return <span className="muted">{t('loadingRepositories')}</span>;
  if (!choices.ok) {
    const { error } = choices;
    let failureMessage: ReactNode;
    if (error.kind === 'notInstalled')
      failureMessage = (
        <>
          <span role="alert">{t('forgeNotInstalled', { cli: forge.cli })}</span>
          <a href={forge.installUrl} target="_blank" rel="noreferrer">
            {t('installInstructions')}
          </a>
        </>
      );
    else if (error.kind === 'loggedOut')
      failureMessage = <span role="alert">{t('forgeLoggedOut', { cli: forge.cli, command: forge.loginCommand })}</span>;
    else
      failureMessage = (
        <span role="alert">
          {t('repositoryListFailed', { reason: toNestedMessage(toForgeErrorMessage(error, forge.cli)) })}
        </span>
      );
    return (
      <div className="repository-error">
        {failureMessage}
        {retryButton}
      </div>
    );
  }
  const { origin, repositories: offered } = choices.value;
  const listed =
    boundRepository && !offered.some(item => isSameRepository(item, boundRepository))
      ? [boundRepository, ...offered]
      : offered;
  const repositories = origin
    ? [
        ...listed.filter(item => isSameRepository(item, origin)),
        ...listed.filter(item => !isSameRepository(item, origin)),
      ]
    : listed;
  const term = query.trim().toLowerCase();
  const shownRepositories = repositories.filter(item => item.path.toLowerCase().includes(term));
  const reachedIndex = shownRepositories.findIndex(item => item.path === highlightedPath);
  function moveOrPickRepository(event: React.KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!shownRepositories.length) return;
      const index =
        reachedIndex < 0
          ? 0
          : Math.max(0, Math.min(shownRepositories.length - 1, reachedIndex + (event.key === 'ArrowDown' ? 1 : -1)));
      const reachedPath = shownRepositories[index].path;
      setHighlightedPath(reachedPath);
      document.getElementById(toOptionId(reachedPath))?.scrollIntoView?.({ block: 'nearest' });
    } else if ((event.key === 'Enter' || event.code === 'Space') && reachedIndex >= 0)
      pick(shownRepositories[reachedIndex]);
    else return;
    event.preventDefault();
  }
  return (
    <div className="repository-picker">
      <input
        type="search"
        aria-label={t('searchRepositories')}
        placeholder={t('searchRepositories')}
        autoComplete="off"
        autoFocus={autoFocus}
        value={query}
        disabled={disabled}
        aria-controls={listId}
        aria-activedescendant={reachedIndex >= 0 ? toOptionId(shownRepositories[reachedIndex].path) : undefined}
        onChange={event => {
          setQuery(event.target.value);
          setHighlightedPath(undefined);
        }}
        onKeyDown={moveOrPickRepository}
      />
      <div
        className="repository-list"
        id={listId}
        role="listbox"
        aria-label={t('repository')}
        onMouseDown={event => event.preventDefault()}
      >
        {shownRepositories.map(item => (
          <button
            type="button"
            role="option"
            key={item.path}
            id={toOptionId(item.path)}
            aria-labelledby={`${toOptionId(item.path)}-path`}
            aria-describedby={`${toOptionId(item.path)}-origin ${toOptionId(item.path)}-current`}
            data-path={item.path}
            aria-selected={isSameRepository(item, selection)}
            className={[isSameRepository(item, selection) && 'on', item.path === highlightedPath && 'reached']
              .filter(Boolean)
              .join(' ')}
            disabled={disabled}
            tabIndex={-1}
            onMouseEnter={() => setHighlightedPath(item.path)}
            onClick={() => pick(item)}
          >
            <span className="repository-path" id={`${toOptionId(item.path)}-path`}>
              {item.path}
            </span>
            {isSameRepository(item, origin) && (
              <small id={`${toOptionId(item.path)}-origin`}>{t('repositoryOrigin')}</small>
            )}
            {isSameRepository(item, boundRepository) && (
              <small id={`${toOptionId(item.path)}-current`}>{t('repositoryCurrent')}</small>
            )}
          </button>
        ))}
        {!shownRepositories.length && <span className="muted repository-empty">{t('noRepositories')}</span>}
      </div>
      <span className="muted repository-source">{t('repositoryListSource', { cli: forge.cli })}</span>
    </div>
  );
}
