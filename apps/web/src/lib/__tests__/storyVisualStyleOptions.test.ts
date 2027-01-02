import { describe, expect, it } from 'vitest';
import { VISUAL_STYLE_OPTIONS, R16_STYLE_VALUES, savedStoryStyle, stylesForAudience } from '../storyVisualStyleOptions';
import { enforceR16Style, STORY_VISUAL_STYLE_BLOCKS } from '../../../../../packages/api/src/lib/storyVisualStyles';

describe('story visual style options', () => {
  it('main app shows all 10 styles, including the new Cartoon value', () => {
    expect(VISUAL_STYLE_OPTIONS).toHaveLength(10);
    expect(stylesForAudience(false)).toHaveLength(10);
    expect(VISUAL_STYLE_OPTIONS.some((o) => o.value === 'CARTOON')).toBe(true);
  });

  it('R16 shows exactly three restricted styles, in brand order', () => {
    const r16 = stylesForAudience(true);
    expect(r16).toHaveLength(3);
    expect(r16.map((o) => o.value)).toEqual(['CARTOON', 'THREE_D_ANIMATED', 'ANIME']);
    expect([...R16_STYLE_VALUES].sort()).toEqual(['ANIME', 'CARTOON', 'THREE_D_ANIMATED']);
  });

  it('R16 labels the third style "3D Animation"', () => {
    const threeD = stylesForAudience(true).find((o) => o.value === 'THREE_D_ANIMATED');
    expect(threeD?.r16Label).toBe('3D Animation');
  });
});

describe('a style saved on a story', () => {
  const r16 = { kids: true, isR16: true };
  const main = { kids: false, isR16: false };

  it('is not old when it can still be chosen', () => {
    expect(savedStoryStyle('ANIME', r16)).toMatchObject({ oldLabel: null });
    expect(savedStoryStyle('WATERCOLOR', main)).toMatchObject({ oldLabel: null });
    expect(savedStoryStyle('comic book', main)).toMatchObject({ oldLabel: null });
  });

  it.each(Object.keys(STORY_VISUAL_STYLE_BLOCKS).filter((key) => !['CARTOON', 'THREE_D_ANIMATED', 'ANIME'].includes(key)))(
    '%s is named as old on a kids story', (key) => {
      const saved = savedStoryStyle(key, r16);
      expect(saved.oldLabel).toBe(VISUAL_STYLE_OPTIONS.find((o) => o.value === key)!.r16Label);
    });

  it('uses the full name for a kids story on the main site', () => {
    expect(savedStoryStyle('WATERCOLOR', { kids: true, isR16: false })).toMatchObject({ oldLabel: 'Watercolor' });
    expect(savedStoryStyle('CINEMATIC_FANTASY', { kids: true, isR16: false }).oldLabel).toBe('Cinematic Fantasy');
  });

  it('names a style this app no longer knows by what was saved', () => {
    expect(savedStoryStyle('soft pencil sketch', main)).toMatchObject({ oldLabel: 'soft pencil sketch' });
  });

  it('says what new pictures will use, the same as the server', () => {
    for (const stored of [...Object.keys(STORY_VISUAL_STYLE_BLOCKS), 'Comic Book', 'soft pencil sketch']) {
      expect(savedStoryStyle(stored, r16).drawnAs.value).toBe(enforceR16Style(stored, 'KIDS'));
      expect(savedStoryStyle(stored, main).drawnAs.value).toBe(enforceR16Style(stored, 'GENERAL'));
    }
    expect(savedStoryStyle(null, r16)).toMatchObject({ oldLabel: null, drawnAs: { value: 'CARTOON' } });
    expect(savedStoryStyle(null, main)).toMatchObject({ oldLabel: null, drawnAs: { value: 'STORYBOOK_ILLUSTRATION' } });
  });
});
