import { describe, expect, it } from 'vitest';
import { extraButton } from './longFilmExtras';

describe('extraButton', () => {
  it('puts the price on the button', () => {
    expect(extraButton('narration', { scenes: 8, credits: 160, done: false })).toEqual({ label: 'Add narration · 160 credits', credits: 160 });
    expect(extraButton('music', { credits: 100, done: false })).toEqual({ label: 'Add music · 100 credits', credits: 100 });
  });

  it('has no price to agree to, so cannot be pressed, until the price is known', () => {
    expect(extraButton('music', undefined).credits).toBeNull();
    expect(extraButton('music', { credits: null, done: false })).toEqual({ label: 'Music unavailable', credits: null });
  });

  it('does not sell the same extra twice', () => {
    expect(extraButton('music', { credits: 100, done: true })).toEqual({ label: 'Music added', credits: null });
    expect(extraButton('narration', { scenes: 0, credits: 0, done: false }).credits).toBeNull();
  });

  it('shows a retry that will not be charged as 0 credits', () => {
    expect(extraButton('music', { credits: 0, done: false })).toEqual({ label: 'Add music · 0 credits', credits: 0 });
  });
});
