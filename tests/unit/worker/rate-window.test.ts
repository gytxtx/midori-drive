import { describe, expect, it } from 'vitest';
import { allowInSlidingWindow } from '../../../worker/rate-window';

describe('allowInSlidingWindow', () => {
  it('allows requests until the limit without recording denied requests', () => {
    const hits: number[] = [];

    expect(allowInSlidingWindow(hits, 1000, 2, 100)).toBe(true);
    expect(allowInSlidingWindow(hits, 1010, 2, 100)).toBe(true);
    expect(allowInSlidingWindow(hits, 1020, 2, 100)).toBe(false);
    expect(hits).toEqual([1000, 1010]);
  });

  it('expires hits only after the full window has elapsed', () => {
    const hits = [1000, 1050];

    expect(allowInSlidingWindow(hits, 1100, 2, 100)).toBe(false);
    expect(hits).toEqual([1000, 1050]);
    expect(allowInSlidingWindow(hits, 1101, 2, 100)).toBe(true);
    expect(hits).toEqual([1050, 1101]);
  });

  it('rejects all requests when the limit is zero', () => {
    const hits: number[] = [];

    expect(allowInSlidingWindow(hits, 1000, 0, 100)).toBe(false);
    expect(hits).toEqual([]);
  });
});
