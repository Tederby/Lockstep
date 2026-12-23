import { describe, expect, it } from 'vitest';
import { WebTokenStore } from '../../src/web/tokenStore.js';

describe('WebTokenStore (Ephemeral Auth & Revocation)', () => {
  it('issues cryptographically random URL-safe tokens and validates within TTL', () => {
    const store = new WebTokenStore(60_000);
    const now = 1_700_000_000_000;
    const rec = store.issue('g1', 'u1', 60_000, now);

    expect(rec.token.length).toBeGreaterThanOrEqual(24);
    expect(rec.token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(store.validate(rec.token, now + 30_000)).toEqual(rec);
    expect(store.validate(rec.token, now + 60_000)).toBeNull();
    expect(store.size()).toBe(0);
  });

  it('replaces previous active token when re-issued for same guild & user', () => {
    const store = new WebTokenStore(60_000);
    const first = store.issue('g1', 'u1');
    const second = store.issue('g1', 'u1');

    expect(second.token).not.toBe(first.token);
    expect(store.validate(first.token)).toBeNull();
    expect(store.validate(second.token)?.userId).toBe('u1');
    expect(store.size()).toBe(1);
  });

  it('revokes all tokens for a specific guild on reset without affecting other guilds', () => {
    const store = new WebTokenStore(60_000);
    const g1u1 = store.issue('g1', 'u1');
    const g1u2 = store.issue('g1', 'u2');
    const g2u1 = store.issue('g2', 'u1');

    const removed = store.revokeGuild('g1');
    expect(removed).toBe(2);
    expect(store.validate(g1u1.token)).toBeNull();
    expect(store.validate(g1u2.token)).toBeNull();
    expect(store.validate(g2u1.token)?.guildId).toBe('g2');
    expect(store.size()).toBe(1);
  });

  it('prunes expired tokens in bulk', () => {
    const store = new WebTokenStore(5_000);
    const t0 = 1_700_000_000_000;
    store.issue('g1', 'u1', 2_000, t0);
    const alive = store.issue('g1', 'u2', 10_000, t0);

    expect(store.pruneExpired(t0 + 5_000)).toBe(1);
    expect(store.validate(alive.token, t0 + 5_000)?.userId).toBe('u2');
    expect(store.size()).toBe(1);
  });
});
