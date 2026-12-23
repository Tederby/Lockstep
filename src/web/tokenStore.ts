import { randomBytes } from 'node:crypto';

export interface WebTokenRecord {
  token: string;
  guildId: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
}

const DEFAULT_TOKEN_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours (covers full multi-cycle match)

/**
 * In-memory ephemeral session token store for Lockstep Web Companion.
 * Tokens are cryptographically random, bounded by TTL, and explicitly revoked
 * when a guild lobby resets or a match ends.
 */
export class WebTokenStore {
  private readonly tokens = new Map<string, WebTokenRecord>();
  private readonly activeTokenByMember = new Map<string, string>();

  constructor(private readonly defaultTtlMs = DEFAULT_TOKEN_TTL_MS) {}

  private memberKey(guildId: string, userId: string): string {
    return `${guildId}::${userId}`;
  }

  public issue(guildId: string, userId: string, ttlMs = this.defaultTtlMs, nowMs = Date.now()): WebTokenRecord {
    const mKey = this.memberKey(guildId, userId);
    const prevToken = this.activeTokenByMember.get(mKey);
    if (prevToken) {
      this.tokens.delete(prevToken);
    }

    const token = randomBytes(24).toString('base64url');
    const record: WebTokenRecord = {
      token,
      guildId,
      userId,
      createdAt: nowMs,
      expiresAt: nowMs + Math.max(1_000, ttlMs)
    };
    this.tokens.set(token, record);
    this.activeTokenByMember.set(mKey, token);
    return record;
  }

  public validate(token: string, nowMs = Date.now()): WebTokenRecord | null {
    if (!token) return null;
    const record = this.tokens.get(token);
    if (!record) return null;
    if (nowMs >= record.expiresAt) {
      this.revokeToken(token);
      return null;
    }
    return record;
  }

  public revokeToken(token: string): boolean {
    const existing = this.tokens.get(token);
    if (!existing) return false;
    this.tokens.delete(token);
    const mKey = this.memberKey(existing.guildId, existing.userId);
    if (this.activeTokenByMember.get(mKey) === token) {
      this.activeTokenByMember.delete(mKey);
    }
    return true;
  }

  public revokeUser(guildId: string, userId: string): boolean {
    const mKey = this.memberKey(guildId, userId);
    const token = this.activeTokenByMember.get(mKey);
    if (!token) return false;
    this.activeTokenByMember.delete(mKey);
    return this.tokens.delete(token);
  }

  public revokeGuild(guildId: string): number {
    let removed = 0;
    for (const [token, record] of this.tokens.entries()) {
      if (record.guildId !== guildId) continue;
      this.tokens.delete(token);
      const mKey = this.memberKey(record.guildId, record.userId);
      if (this.activeTokenByMember.get(mKey) === token) {
        this.activeTokenByMember.delete(mKey);
      }
      removed += 1;
    }
    return removed;
  }

  public pruneExpired(nowMs = Date.now()): number {
    let removed = 0;
    for (const [token, record] of this.tokens.entries()) {
      if (nowMs >= record.expiresAt) {
        this.revokeToken(token);
        removed += 1;
      }
    }
    return removed;
  }

  public size(): number {
    return this.tokens.size;
  }
}
