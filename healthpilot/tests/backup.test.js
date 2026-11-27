import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BEFORE_KEY, KEY, keepCopy, parseBackup, summarize } from '../src/lib/backup.js';
import { initialState, reducer } from '../src/lib/store.jsx';

const good = { ...initialState, profile: { name: 'Asha' }, days: { '2026-11-02': { entries: [] }, '2026-11-26': { entries: [] } } };

describe('parseBackup', () => {
  it('accepts a saved state', () => {
    expect(parseBackup(JSON.stringify(good)).profile.name).toBe('Asha');
  });
  it('accepts an older backup without the newer sections', () => {
    expect(parseBackup(JSON.stringify({ days: {}, profile: null })).days).toEqual({});
  });
  it.each([
    ['not JSON', 'hello'],
    ['no days', JSON.stringify({ profile: {} })],
    ['days is a list', JSON.stringify({ days: [] })],
    ['workouts not an object', JSON.stringify({ days: {}, workouts: 'x' })],
    ['customFoods not a list', JSON.stringify({ days: {}, customFoods: {} })],
    ['profile not an object', JSON.stringify({ days: {}, profile: 'me' })],
  ])('rejects %s', (_, text) => {
    expect(() => parseBackup(text)).toThrow();
  });
  it('restored data loads through the store unchanged', () => {
    const s = reducer(initialState, { type: 'IMPORT', state: parseBackup(JSON.stringify(good)) });
    expect(s.profile.name).toBe('Asha');
    expect(Object.keys(s.days)).toHaveLength(2);
  });
});

describe('summarize', () => {
  it('counts logged days and finds the first and last', () => {
    expect(summarize(good)).toEqual({ count: 2, first: '2026-11-02', last: '2026-11-26', hasProfile: true });
  });
  it('handles nothing saved', () => {
    expect(summarize(null)).toEqual({ count: 0, first: null, last: null, hasProfile: false });
  });
});

describe('keepCopy', () => {
  let store;
  beforeEach(() => {
    store = new Map();
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: (k) => { store.delete(k); },
    };
  });
  afterEach(() => { delete globalThis.localStorage; });

  it('keeps a copy of real data', () => {
    store.set(KEY, JSON.stringify(good));
    expect(keepCopy()).toBe(true);
    expect(store.get(BEFORE_KEY)).toBe(store.get(KEY));
  });
  it('drops an older copy when there is nothing worth keeping now', () => {
    store.set(BEFORE_KEY, 'old');
    store.set(KEY, JSON.stringify(initialState));
    expect(keepCopy()).toBe(true);
    expect(store.has(BEFORE_KEY)).toBe(false);
  });
  it('reports failure when the copy cannot be saved', () => {
    store.set(KEY, JSON.stringify(good));
    globalThis.localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    expect(keepCopy()).toBe(false);
  });
});
