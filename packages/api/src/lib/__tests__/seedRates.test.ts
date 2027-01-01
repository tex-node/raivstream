import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STORY_BACKGROUND_MUSIC_FEATURE_KEY, STORY_MOVIE_RENDER_FEATURE_KEY, STORY_SPEECH_GENERATION_FEATURE_KEY } from '../credits';

// Read as text: importing the seed would run it against a database.
const seed = readFileSync(join(__dirname, '../../../../database/seed.ts'), 'utf8');

describe('the seeded credit rates', () => {
  it.each([STORY_SPEECH_GENERATION_FEATURE_KEY, STORY_BACKGROUND_MUSIC_FEATURE_KEY, STORY_MOVIE_RENDER_FEATURE_KEY])('includes %s', (key) => {
    expect(seed).toContain(`'${key}'`);
  });

  it('never overwrites a rate an admin has changed', () => {
    expect(seed).toMatch(/featureCreditRate\.upsert\(\{[^}]*\},\s*update: \{\},/);
  });
});
