import { describe, expect, it } from 'vitest';
import { clampDuration, generationCredits } from '../generationPrice';

const h3 = { creditCost: 640, creditsPerSecond: 128, minDuration: 4, maxDuration: 15 };

describe('the AI Studio price follows the chosen length', () => {
  it('charges each second', () => {
    expect(generationCredits(h3, 5)).toBe(640);
    expect(generationCredits(h3, 10)).toBe(1280);
  });
  it('prices the length the model can make, not the slider value left over from another model', () => {
    expect(clampDuration(h3, 1)).toBe(4);
    expect(generationCredits(h3, 1)).toBe(512);
    expect(generationCredits(h3, 60)).toBe(1920);
  });
  it('keeps the flat price for models without a rate per second', () => {
    expect(generationCredits({ ...h3, creditsPerSecond: null, creditCost: 80 }, 10)).toBe(80);
    expect(generationCredits(undefined, 5)).toBeNull();
  });
});
