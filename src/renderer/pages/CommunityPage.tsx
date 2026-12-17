import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  ExternalLink,
  Gamepad2,
  List,
  Newspaper,
  RefreshCw,
  Search,
  Trophy,
  Users,
} from 'lucide-react';
import type {
  AzGameEntry,
  BlogPostDetail,
  BlogPostItem,
  CommunityTab,
  DeveloperItem,
  LeaderboardData,
  LeaderboardUser,
  ProfileListItem,
} from '../../shared/types';
import { ListGamesView, profileListViewProps } from '../components/ListGamesView';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import styles from './CommunityPage.module.scss';

const TABS: { id: CommunityTab; label: string; icon: typeof Users }[] = [
  { id: 'developers', label: 'Developers', icon: Users },
  { id: 'lists', label: 'Member Lists', icon: List },
  { id: 'blog', label: 'Blog & News', icon: Newspaper },
  { id: 'az', label: 'A–Z Index', icon: Gamepad2 },
  { id: 'leaderboard', label: 'Leaderboard', icon: Trophy },
];

const AZ_PAGE_SIZE = 300;

interface CommunityPageProps {
  openGame: (slug: string) => void;
  blur?: boolean;
  notify: (message: string) => void;
}

export function CommunityPage({ openGame, blur, notify }: CommunityPageProps) {
  const [tab, setTab] = useState<CommunityTab>('developers');
  const [developers, setDevelopers] = useState<DeveloperItem[]>([]);
  const [selectedDeveloper, setSelectedDeveloper] = useState<DeveloperItem | null>(null);
  const [lists, setLists] = useState<ProfileListItem[]>([]);
  const [selectedList, setSelectedList] = useState<ProfileListItem | null>(null);
  const [selectedPost, setSelectedPost] = useState<BlogPostItem | null>(null);
  const [postDetail, setPostDetail] = useState<BlogPostDetail | null>(null);
  const [selectedUser, setSelectedUser] = useState<LeaderboardUser | null>(null);
  const [posts, setPosts] = useState<BlogPostItem[]>([]);
  const [az, setAz] = useState<AzGameEntry[]>([]);
  const [board, setBoard] = useState<LeaderboardData>({ topUsers: [], rules: [] });
  const [loading, setLoading] = useState(false);
  const [azFilter, setAzFilter] = useState('');

  const load = useCallback(
    async (force = false) => {
      setLoading(true);
      try {
        if (tab === 'developers') setDevelopers((await window.desktop?.store.getDevelopers(force)) || []);
        else if (tab === 'lists') setLists((await window.desktop?.store.getCommunityLists(force)) || []);
        else if (tab === 'blog') setPosts((await window.desktop?.store.getBlogPosts(force)) || []);
        else if (tab === 'az') setAz((await window.desktop?.store.getAzGames(force)) || []);
        else setBoard((await window.desktop?.store.getLeaderboard(force)) || { topUsers: [], rules: [] });
      } catch (err: unknown) {
        notify(err instanceof Error ? err.message : 'Failed to load LewdZone community data');
      } finally {
        setLoading(false);
      }
    },
    [tab, notify]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const openExternal = (url: string) => {
    void window.desktop?.app
      .openExternal(url)
      .catch(() => notify('Could not open that LewdZone page.'));
  };

  const azFiltered = useMemo(() => {
    const q = azFilter.trim().toLowerCase();
    const matches = q ? az.filter((g) => g.title.toLowerCase().includes(q)) : az;
    return { total: matches.length, visible: matches.slice(0, AZ_PAGE_SIZE) };
  }, [az, azFilter]);

  return (
    <div className={styles.page}>
      <div className={styles.header}>
        <div>
          <h1>Community</h1>
          <p>Developers, member lists, news, the full game index, and LewdZone points.</p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => void load(true)} disabled={loading}>
          <RefreshCw size={13} /> Refresh
        </Button>
      </div>

      <div className={styles.tabs}>
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              className={`${styles.tabBtn} ${tab === t.id ? styles.tabActive : ''}`}
              onClick={() => {
                setTab(t.id);
                setSelectedList(null);
                setSelectedDeveloper(null);
                setSelectedPost(null);
                setSelectedUser(null);
              }}
            >
              <Icon size={14} /> {t.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <EmptyState
          icon={<RefreshCw size={20} />}
          title="Loading community data..."
          description="Fetching the latest content from LewdZone."
        />
      ) : tab === 'developers' ? (
        selectedDeveloper ? (
          <ListGamesView
            title={selectedDeveloper.name}
            externalUrl={selectedDeveloper.url}
            metaItems={[selectedDeveloper.plays ? `${selectedDeveloper.plays} plays` : ''].filter(Boolean)}
            loadGames={async () =>
              (await window.desktop?.store.getDeveloperGames(selectedDeveloper.url || selectedDeveloper.slug)) ||
              []
            }
            loadKey={`dev:${selectedDeveloper.slug}`}
            backLabel="Back to Developers"
            onBack={() => setSelectedDeveloper(null)}
            openGame={openGame}
            blur={blur}
          />
        ) : developers.length === 0 ? (
          <EmptyState icon={<Users size={22} />} title="No developers found" description="Try refreshing." />
        ) : (
          <div className={styles.devGrid}>
            {developers.map((dev) => (
              <button
                key={dev.slug}
                className={styles.devCard}
                onClick={() => setSelectedDeveloper(dev)}
                title={`View games by ${dev.name}`}
              >
                {dev.covers.length > 0 ? (
                  <span className={styles.devCovers}>
                    {dev.covers.map((src, i) => (
                      <img
                        key={i}
                        src={src}
                        alt=""
                        loading="lazy"
                        className={blur ? styles.blurred : ''}
                      />
                    ))}
                  </span>
                ) : (
                  <span className={styles.devCoverFallback} aria-hidden="true">
                    {dev.name.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span className={styles.devNameRow}>
                  <span className={styles.devName}>{dev.name}</span>
                </span>
                <span className={styles.devMeta}>
                  {dev.gameCount !== undefined
                    ? `${dev.gameCount} game${dev.gameCount === 1 ? '' : 's'}`
                    : 'Developer'}
                  {dev.plays ? ` · ${dev.plays} plays` : ''}
                </span>
              </button>
            ))}
          </div>
        )
      ) : tab === 'lists' ? (
        selectedList ? (
          <ListGamesView
            {...profileListViewProps(selectedList)}
            onBack={() => setSelectedList(null)}
            openGame={openGame}
            blur={blur}
          />
        ) : lists.length === 0 ? (
          <EmptyState icon={<List size={22} />} title="No lists found" description="Try refreshing." />
        ) : (
          <div className={styles.listGrid}>
            {lists.map((item) => (
              <button
                key={item.id}
                className={styles.listCard}
                onClick={() => setSelectedList(item)}
                aria-label={`Open list ${item.title}`}
              >
                {item.coverUrl ? (
                  <img
                    className={`${styles.listCover} ${blur ? styles.blurred : ''}`}
                    src={item.coverUrl}
                    alt=""
                    loading="lazy"
                  />
                ) : (
                  <div className={styles.listCoverPlaceholder}>
                    <List size={22} />
                  </div>
                )}
                <span className={styles.listDetails}>
                  <strong>{item.title}</strong>
                  {item.description && <span>{item.description}</span>}
                  <span className={styles.listStats}>
                    {[
                      item.gameCount !== undefined
                        ? `${item.gameCount} game${item.gameCount === 1 ? '' : 's'}`
                        : '',
                      item.viewCount !== undefined
                        ? `${item.viewCount.toLocaleString()} views`
                        : '',
                      item.isAutomatic ? 'Auto-updated' : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )
      ) : tab === 'blog' ? (
        selectedPost ? (
          <div>
            <div className={styles.postTopBar}>
              <Button variant="ghost" size="sm" onClick={() => { setSelectedPost(null); setPostDetail(null); }}>
                <ArrowLeft size={13} /> Back to Blog
              </Button>
              <Button variant="ghost" size="sm" onClick={() => openExternal(selectedPost.url)}>
                <ExternalLink size={13} /> Open on LewdZone
              </Button>
            </div>
            <article className={styles.postArticleView}>
              <h2>{postDetail?.title || selectedPost.title}</h2>
              {(postDetail?.date || selectedPost.date) && (
                <p className={styles.postDate}>{postDetail?.date || selectedPost.date}</p>
              )}
              {postDetail ? (
                // Parser-sanitized upstream (scripts/handlers stripped, URLs absolutized).
                <div dangerouslySetInnerHTML={{ __html: postDetail.html }} />
              ) : (
                <p className={styles.muted}>Loading article…</p>
              )}
            </article>
          </div>
        ) : posts.length === 0 ? (
          <EmptyState icon={<Newspaper size={22} />} title="No posts found" description="Try refreshing." />
        ) : (
          <div className={styles.postList}>
            {posts.map((post) => (
              <button
                key={post.slug}
                className={styles.postCard}
                onClick={() => {
                  setSelectedPost(post);
                  setPostDetail(null);
                  void window.desktop?.store
                    .getBlogPost(post.url || post.slug)
                    .then((detail) => setPostDetail(detail))
                    .catch(() => notify('Could not load that article.'));
                }}
              >
                <span className={styles.postBody}>
                  {post.date && <span className={styles.postDate}>{post.date}</span>}
                  <strong>{post.title}</strong>
                  {post.excerpt && <span className={styles.postExcerpt}>{post.excerpt}</span>}
                </span>
                <ArrowUpRight size={16} className={styles.postArrow} />
              </button>
            ))}
          </div>
        )
      ) : tab === 'az' ? (
        <>
          <div className={styles.azToolbar}>
            <div className={styles.azSearch}>
              <Search size={14} />
              <input
                placeholder={`Filter ${az.length.toLocaleString()} games...`}
                value={azFilter}
                onChange={(e) => setAzFilter(e.target.value)}
              />
            </div>
            <span className={styles.azCount}>
              {azFiltered.total.toLocaleString()} match{azFiltered.total === 1 ? '' : 'es'}
              {azFiltered.total > AZ_PAGE_SIZE ? ` · showing first ${AZ_PAGE_SIZE}` : ''}
            </span>
          </div>
          {azFiltered.visible.length === 0 ? (
            <EmptyState icon={<Gamepad2 size={22} />} title="No games match" description="Try another filter." />
          ) : (
            <div className={styles.azGrid}>
              {azFiltered.visible.map((g) => (
                <button key={g.slug} className={styles.azLink} onClick={() => openGame(g.slug)} title={g.title}>
                  {g.title}
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <div className={styles.boardLayout}>
          <section className={styles.panel}>
            <h2>Top Users</h2>
            {selectedUser && (
              <div className={styles.userDetail}>
                <div className={styles.userDetailMain}>
                  <span className={styles.userName}>{selectedUser.username}</span>
                  {selectedUser.tier && <Badge tone="accent">{selectedUser.tier}</Badge>}
                  {selectedUser.note && <span className={styles.userNote}>{selectedUser.note}</span>}
                </div>
                <Button variant="ghost" size="sm" onClick={() => openExternal(selectedUser.url)}>
                  <ExternalLink size={13} /> View on LewdZone
                </Button>
              </div>
            )}
            {board.topUsers.length === 0 ? (
              <p className={styles.muted}>No ranked members returned. Try refreshing.</p>
            ) : (
              board.topUsers.map((user, i) => (
                <button
                  key={user.url}
                  className={styles.userRow}
                  onClick={() => setSelectedUser((prev) => (prev?.url === user.url ? null : user))}
                  aria-expanded={selectedUser?.url === user.url}
                >
                  <span className={styles.userRank}>#{i + 1}</span>
                  <span className={styles.userName}>{user.username}</span>
                  {user.tier && <Badge tone="accent">{user.tier}</Badge>}
                  {user.note && <span className={styles.userNote}>{user.note}</span>}
                </button>
              ))
            )}
          </section>
          <section className={styles.panel}>
            <h2>How Points Are Earned</h2>
            {board.rules.length === 0 ? (
              <p className={styles.muted}>Points rules unavailable.</p>
            ) : (
              board.rules.map((rule) => (
                <div key={rule.action} className={styles.ruleRow}>
                  <div>
                    <strong>{rule.action}</strong>
                    {rule.description && <span>{rule.description}</span>}
                  </div>
                  <div className={styles.rulePoints}>
                    <strong>{rule.points}</strong>
                    {rule.dailyCap && <span>{rule.dailyCap}</span>}
                  </div>
                </div>
              ))
            )}
          </section>
        </div>
      )}
    </div>
  );
}
