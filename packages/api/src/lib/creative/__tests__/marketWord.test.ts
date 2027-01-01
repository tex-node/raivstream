import { describe, expect, it } from 'vitest';
import { detectProjectType } from '../intent/interpreter';

describe('the word "market"', () => {
  it.each([
    'A story about a girl who gets lost in the market.',
    'A young woman finds a lost child at the night market and walks her home.',
    'In the market a boy meets a talking parrot.',
  ])('a story set in one is a story: %s', (text) => {
    expect(detectProjectType(text).type).toBe('STORY');
  });

  it.each(['Market my new shea butter to young women.', 'Help me market our candles.', 'Create a marketing video for my serum.'])(
    'marketing something is an advert: %s',
    (text) => expect(detectProjectType(text).type).toBe('COMMERCIAL'),
  );
});
