import { loadImage, type Image } from '@napi-rs/canvas';

/**
 * In-memory per-match cache of pre-fetched Discord player avatars (64x64 / 128x128 PNG).
 * Populated ONCE at match start (`startMatch`) so Night -> Day pre-rendering performs
 * zero network calls and never risks Discord's 3-second interaction deadline.
 */
export class AvatarCache {
  private readonly images = new Map<string, Image>();

  public get(playerId: string): Image | undefined {
    return this.images.get(playerId);
  }

  public set(playerId: string, image: Image): void {
    this.images.set(playerId, image);
  }

  public size(): number {
    return this.images.size;
  }

  public clear(): void {
    this.images.clear();
  }

  /**
   * Pre-fetches avatar URLs in parallel with a short timeout per avatar.
   * Individual failures are ignored cleanly (renderer falls back to vintage ink monogram).
   */
  public async prefetchFromUrls(
    entries: Array<{ playerId: string; avatarUrl: string }>,
    timeoutMs = 4000
  ): Promise<void> {
    await Promise.allSettled(
      entries.map(async ({ playerId, avatarUrl }) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const res = await fetch(avatarUrl, { signal: controller.signal });
          if (!res.ok) return;
          const arrBuf = await res.arrayBuffer();
          const img = await loadImage(Buffer.from(arrBuf));
          this.images.set(playerId, img);
        } catch {
          // Graceful fallback to diegetic monogram portrait
        } finally {
          clearTimeout(timer);
        }
      })
    );
  }
}
