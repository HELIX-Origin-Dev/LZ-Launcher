import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUp, ExternalLink, Inbox, RefreshCw } from 'lucide-react';
import type { GameRequestItem, GameRequestStatus, LewdZoneAuthState } from '../../shared/types';
import { SafeImage } from '../components/SafeImage';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import styles from './RequestsPage.module.scss';

const STATUSES: Array<{ value: GameRequestStatus; label: string }> = [
  { value: 'open', label: 'Open' },
  { value: 'accepted', label: 'Accepted' },
  { value: 'done', label: 'Done' },
  { value: 'closed', label: 'Declined' },
];

interface RequestsPageProps {
  authState: LewdZoneAuthState;
  navigate: (route: { page: 'profile' }) => void;
  notify: (message: string) => void;
}

export function RequestsPage({ authState, navigate, notify }: RequestsPageProps) {
  const [status, setStatus] = useState<GameRequestStatus>('open');
  const [sort, setSort] = useState<'votes' | 'new'>('votes');
  const [requests, setRequests] = useState<GameRequestItem[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [votingIds, setVotingIds] = useState<Set<number>>(() => new Set());

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const items = (await window.desktop?.auth.getRequests(status, sort)) || [];
      if (authState.isAuthenticated && items.length > 0) {
        try {
          const userState = await window.desktop?.auth.getRequestUserState(items.map((item) => item.id));
          const voted = new Set(userState?.voted || []);
          const mine = new Set(userState?.mine || []);
          setRequests(
            items.map((item) => ({
              ...item,
              voted: voted.has(item.id),
              ownRequest: mine.has(item.id),
            }))
          );
        } catch (stateError) {
          setRequests(items);
          notify(
            stateError instanceof Error
              ? `Requests loaded, but your vote status could not be read: ${stateError.message}`
              : 'Requests loaded, but your vote status could not be read.'
          );
        }
      } else {
        setRequests(items);
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load game requests.');
    } finally {
      setLoading(false);
    }
  }, [authState.isAuthenticated, notify, sort, status]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  const filteredRequests = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return requests;
    return requests.filter((request) =>
      [request.title, request.requestType, request.currentVersion, request.requester]
        .filter(Boolean)
        .some((value) => value!.toLowerCase().includes(query))
    );
  }, [requests, search]);

  const vote = async (request: GameRequestItem) => {
    if (!authState.isAuthenticated) {
      notify('Sign in with your LewdZone username and password to vote for requests.');
      navigate({ page: 'profile' });
      return;
    }
    if (request.status !== 'open' || request.ownRequest || votingIds.has(request.id)) return;

    setVotingIds((current) => new Set(current).add(request.id));
    try {
      const result = await window.desktop?.auth.voteForRequest(request.id);
      if (!result) return;
      setRequests((current) =>
        current.map((item) =>
          item.id === request.id ? { ...item, voted: result.voted, votes: result.votes } : item
        )
      );
      notify(result.voted ? 'Your request vote was added.' : 'Your request vote was removed.');
    } catch (voteError) {
      notify(voteError instanceof Error ? voteError.message : 'Could not update your vote.');
    } finally {
      setVotingIds((current) => {
        const next = new Set(current);
        next.delete(request.id);
        return next;
      });
    }
  };

  if (loading) {
    return (
      <EmptyState
        icon={<RefreshCw size={20} />}
        title="Loading game requests..."
        description="Fetching the latest community requests from LewdZone."
      />
    );
  }

  if (error) {
    return (
      <EmptyState
        icon={<Inbox size={22} />}
        title="Could not load requests"
        description={error}
        action={
          <Button variant="primary" onClick={() => void loadRequests()}>
            Retry
          </Button>
        }
      />
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1>Game Requests</h1>
          <p>Browse what the community is asking for and vote on open requests.</p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void window.desktop?.app.openExternal('https://lewdzone.com/requests/new/')}
        >
          <ExternalLink size={13} /> Request a Game
        </Button>
      </header>

      <nav className={styles.filters} aria-label="Request status">
        <div className={styles.statusTabs}>
          {STATUSES.map((item) => (
            <button
              key={item.value}
              className={`${styles.filterButton} ${status === item.value ? styles.filterActive : ''}`}
              onClick={() => setStatus(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className={styles.sortTabs} aria-label="Sort requests">
          <button
            className={`${styles.filterButton} ${sort === 'votes' ? styles.filterActive : ''}`}
            onClick={() => setSort('votes')}
          >
            Most Votes
          </button>
          <button
            className={`${styles.filterButton} ${sort === 'new' ? styles.filterActive : ''}`}
            onClick={() => setSort('new')}
          >
            Newest
          </button>
        </div>
      </nav>

      <input
        className={styles.search}
        type="search"
        aria-label="Search requests"
        placeholder="Search requests..."
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />

      {filteredRequests.length === 0 ? (
        <EmptyState
          icon={<Inbox size={22} />}
          title={search ? 'No matching requests' : 'No requests in this category'}
          description={search ? 'Try another search.' : 'Check another status or come back later.'}
        />
      ) : (
        <ul className={styles.requestList}>
          {filteredRequests.map((request) => {
            const voting = votingIds.has(request.id);
            return (
              <li key={request.id} className={styles.requestRow}>
                <button
                  type="button"
                  className={`${styles.voteButton} ${request.voted ? styles.voted : ''}`}
                  onClick={() => void vote(request)}
                  disabled={voting || request.status !== 'open' || request.ownRequest}
                  aria-pressed={request.voted}
                  aria-label={`${request.votes} votes${request.voted ? ', you voted' : ''}`}
                  title={
                    request.ownRequest
                      ? 'You created this request; your vote already counts.'
                      : request.status !== 'open'
                        ? 'Only open requests can be voted on.'
                        : request.voted
                          ? 'Remove your vote'
                          : 'Vote for this request'
                  }
                >
                  {voting ? <RefreshCw size={15} className={styles.spinning} /> : <ArrowUp size={16} />}
                  <span>{request.votes.toLocaleString()}</span>
                </button>
                <SafeImage
                  src={request.coverUrl}
                  loading="lazy"
                  className={styles.cover}
                  fallback={
                    <div className={styles.coverPlaceholder}>
                      <Inbox size={20} />
                    </div>
                  }
                />
                <div className={styles.requestDetails}>
                  <a
                    className={styles.requestTitle}
                    href={request.url}
                    onClick={(event) => {
                      event.preventDefault();
                      void window.desktop?.app.openExternal(request.url);
                    }}
                  >
                    {request.title}
                  </a>
                  <span className={styles.requestType}>{request.requestType}</span>
                  <div className={styles.requestMeta}>
                    {request.currentVersion && <span>On site: {request.currentVersion}</span>}
                    {request.requester && <span>{request.requester}</span>}
                    {request.requestedAt && <span>{request.requestedAt}</span>}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
