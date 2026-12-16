import { randomBytes, randomInt } from 'node:crypto';
import type { MediaDatabase, FeedFilters } from './db.js';
import { toMediaDto, type FeedScope, type MediaDto } from './types.js';

interface FeedSession {
  ids: number[];
  known: Set<number>;
  filters: FeedFilters;
  seed: number;
  createdAt: number;
}

export interface FeedPage {
  session: string;
  seed: number;
  page: number;
  limit: number;
  total: number;
  hasMore: boolean;
  items: MediaDto[];
  pending: number;
}

export class FeedService {
  private readonly sessions = new Map<string, FeedSession>();
  private readonly ttlMs = 3 * 60 * 60 * 1000;

  constructor(private readonly db: MediaDatabase) {}

  create(filters: FeedFilters, limit: number, seed = randomInt(1, 0x7fffffff)): FeedPage {
    this.prune();
    const session = randomBytes(12).toString('base64url');
    const ids = this.db.feedIds(filters, seed);
    const pending = this.db.countPendingForFeed(filters);
    this.sessions.set(session, { ids, known: new Set(ids), filters: { ...filters }, seed, createdAt: Date.now() });
    return this.pageFromIds(session, ids, 1, limit, seed, pending);
  }

  next(sessionId: string, page: number, limit: number): FeedPage | null {
    this.prune();
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    // Append only videos that became ready after this viewing session began. Existing order and cursor stay stable.
    for (const id of this.db.feedIds(session.filters, session.seed)) {
      if (session.known.has(id)) continue;
      session.known.add(id);
      session.ids.push(id);
    }
    const pending = this.db.countPendingForFeed(session.filters);
    return this.pageFromIds(sessionId, session.ids, Math.max(1, page), Math.min(20, Math.max(1, limit)), session.seed, pending);
  }

  private pageFromIds(sessionId: string, ids: number[], page: number, limit: number, seed: number, pending: number): FeedPage {
    const safeLimit = Math.min(20, Math.max(1, limit));
    const start = (page - 1) * safeLimit;
    const slice = ids.slice(start, start + safeLimit);
    const rows = this.db.getByIds(slice);
    return {
      session: sessionId,
      seed,
      page,
      limit: safeLimit,
      total: ids.length,
      hasMore: start + safeLimit < ids.length || pending > 0,
      items: rows.map(toMediaDto),
      pending,
    };
  }

  private prune(): void {
    const cutoff = Date.now() - this.ttlMs;
    for (const [key, session] of this.sessions) {
      if (session.createdAt < cutoff) this.sessions.delete(key);
    }
    while (this.sessions.size > 200) {
      const oldest = this.sessions.keys().next().value as string | undefined;
      if (!oldest) break;
      this.sessions.delete(oldest);
    }
  }
}

export function parseFeedScope(value: unknown): FeedScope {
  return value === 'unwatched' || value === 'favorites' || value === 'continue' || value === 'recent'
    ? value
    : 'discover';
}
