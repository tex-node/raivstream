import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  allowOwnCreditsOnce, OWN_CHOICE_MS, paymentHeaders, readClassWork, startClassWork, stopClassWork,
} from './classWork';

const op = (path: string, type = 'mutation') => ({ path, type });
const work = { classId: 'class-1', title: 'Class 1', userId: 'ada' };

describe('what each request says about who pays', () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => kept.get(k) ?? null,
        setItem: (k: string, v: string) => void kept.set(k, v),
        removeItem: (k: string) => void kept.delete(k),
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('names the class while class work is on, and nothing otherwise', () => {
    expect(paymentHeaders([op('generation.create')])).toEqual({});
    startClassWork(work);
    expect(paymentHeaders([op('generation.create')])).toEqual({ 'x-raiv-class': 'class-1' });
    stopClassWork();
    expect(paymentHeaders([op('generation.create')])).toEqual({});
  });

  it('sends the own-credits choice once, for that action only', () => {
    allowOwnCreditsOnce('generation.create');
    expect(paymentHeaders([op('story.generateScenes')])).toEqual({});
    expect(paymentHeaders([op('generation.create', 'query')])).toEqual({});
    expect(paymentHeaders([op('generation.create')])).toEqual({ 'x-raiv-own-credits': 'generation.create' });
    expect(paymentHeaders([op('generation.create')])).toEqual({});
  });

  it('does not stretch one choice over several jobs sent together', () => {
    allowOwnCreditsOnce('generation.create');
    expect(paymentHeaders([op('generation.create'), op('generation.create')])).toEqual({});
    expect(paymentHeaders([op('generation.create')])).toEqual({});
  });

  it('forgets a choice that was not used soon', () => {
    allowOwnCreditsOnce('generation.create', 0);
    expect(paymentHeaders([op('generation.create')], OWN_CHOICE_MS + 1)).toEqual({});
  });

  it('ignores damaged saved data', () => {
    window.localStorage.setItem('rv_class_work', '{oops');
    expect(readClassWork()).toBeNull();
  });
});
