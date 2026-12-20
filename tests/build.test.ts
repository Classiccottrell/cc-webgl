import { describe, expect, it } from 'vitest';
import { BUILD } from '../src/index.js';

describe('BUILD', () => {
  it('reports source when no build stamp was compiled in', () => {
    // `npm run check` confirms that the built dist/ carries the checkout's commit instead.
    expect(BUILD).toEqual({ commit: 'source', dirty: false });
  });
});
