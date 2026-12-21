export interface SeededRng {
  /** Returns float in [0, 1) */
  next(): number;
  /** Returns integer in [0, maxExclusive) */
  nextInt(maxExclusive: number): number;
  /** Returns current internal 32-bit state for serialization */
  getState(): number;
  /** Returns a deterministically shuffled copy of the array */
  shuffle<T>(items: readonly T[]): T[];
  /** Picks one item deterministically from a non-empty array */
  pick<T>(items: readonly T[]): T;
}

/**
 * Mulberry32 deterministic PRNG.
 * Pure, dependency-free, reproducible across platforms.
 */
export function createSeededRng(initialSeed: number): SeededRng {
  let state = initialSeed >>> 0;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const nextInt = (maxExclusive: number): number => {
    if (maxExclusive <= 0) {
      throw new Error(`maxExclusive must be > 0, got ${maxExclusive}`);
    }
    return Math.floor(next() * maxExclusive);
  };

  const shuffle = <T>(items: readonly T[]): T[] => {
    const arr = [...items];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = nextInt(i + 1);
      const tmp = arr[i]!;
      arr[i] = arr[j]!;
      arr[j] = tmp;
    }
    return arr;
  };

  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) {
      throw new Error('Cannot pick from an empty array');
    }
    return items[nextInt(items.length)]!;
  };

  return {
    next,
    nextInt,
    getState: () => state,
    shuffle,
    pick
  };
}
