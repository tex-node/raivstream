import { afterEach, describe, expect, it, vi } from 'vitest';
import { askHomer, buildGuidePrompt, fewestKept, IDEA_MAX_CHARS, type GuideKind, type GuideStory } from '../storyGuide';
import { deriveLeaning, STORY_STYLES, STYLE_GUIDES, styleSlots, type StoryStyle } from '../storyStyles';
import { STYLE_DEFAULTS } from '../../creative/styleDefaults';

const PEOPLE = /hitchcock|welles|keaton|chaplin|michael|bay\b/i;
const allow = async () => ({ allowed: true });
const STORY: GuideStory = {
  title: 'The Coat',
  kids: false,
  paragraphs: ['Ada finds a letter.', 'She runs to the lagoon.', 'The boat is gone.'],
  facts: ['Ada, hero, yellow dress'],
};

function item(index: number, over: Record<string, unknown> = {}) {
  const own = (word: string) => `${word}${index}`;
  return { title: own('title'), text: `${own('ada')} ${own('opens')} ${own('boat')} ${own('sings')}`, why: own('because'), keep: 3, nextAnswer: own('who'), storyline: 1, ...over };
}
const reply = (count: number, over: (index: number) => Record<string, unknown> = () => ({})) =>
  JSON.stringify({ missing: ['Nobody says who wrote the letter.'], suggestions: Array.from({ length: count }, (_, index) => item(index, over(index))) });
const four = styleSlots('homer', 4);

describe('the five styles', () => {
  it('never uses a person\'s name in a label, a technique or a prompt', () => {
    expect(JSON.stringify(STYLE_GUIDES)).not.toMatch(PEOPLE);
    expect(JSON.stringify(STYLE_DEFAULTS)).not.toMatch(PEOPLE);
    for (const kind of ['IDEA', 'FINISH', 'ENDING', 'CLIFFHANGER'] as GuideKind[]) {
      for (const kids of [true, false]) {
        const prompt = buildGuidePrompt(kind, { ...STORY, kids }, STORY_STYLES.map((style) => [style]));
        expect(prompt.system + prompt.user).not.toMatch(PEOPLE);
      }
    }
  });

  it('has a camera look for every style', () => {
    for (const style of STORY_STYLES) expect(STYLE_DEFAULTS[style].neutral).toBe(false);
  });

  it('can be chosen, mixed or left out', () => {
    expect(new Set(four.flat()).size).toBe(4);
    expect(styleSlots('none', 4)).toEqual([[], [], []]);
    expect(styleSlots(['drama'], 4)).toEqual([['drama'], ['drama'], ['drama']]);
    expect(styleSlots(['drama', 'action'], 4)).toEqual([['drama'], ['action'], ['drama', 'action']]);
    expect(styleSlots(['drama', 'action', 'comedy', 'suspense'], 4)).toHaveLength(4);
  });
});

describe('leaning', () => {
  const rows = (style: StoryStyle, status: string, count: number) => Array.from({ length: count }, () => ({ styles: [style], status }));

  it('comes only from accepted and rejected suggestions', () => {
    expect(deriveLeaning([...rows('drama', 'OFFERED', 9), ...rows('drama', 'UNDONE', 3)]).favourite).toBeNull();
    const leaning = deriveLeaning([...rows('action', 'ACCEPTED', 3), ...rows('action', 'REJECTED', 1), ...rows('drama', 'ACCEPTED', 1)]);
    expect(leaning.favourite).toMatchObject({ style: 'action', accepted: 3, rejected: 1 });
    expect(leaning.because).toBe('You used 3 Action suggestions and turned down 1.');
    expect(leaning.order[0]).toBe('action');
  });

  it('claims no favourite on a tie or when everything is rejected', () => {
    expect(deriveLeaning([...rows('action', 'ACCEPTED', 1), ...rows('drama', 'ACCEPTED', 1)]).favourite).toBeNull();
    expect(deriveLeaning(rows('action', 'REJECTED', 2)).favourite).toBeNull();
  });

  it('gives every style a turn before there is a leaning', () => {
    const first = deriveLeaning([]).order.slice(0, 4);
    const next = deriveLeaning(first.map((style) => ({ styles: [style], status: 'OFFERED' }))).order.slice(0, 4);
    expect(new Set([...first, ...next]).size).toBe(5);
  });
});

describe('asking Homer', () => {
  it('tells the model the story, the fixed facts and each style, and treats the story as material', async () => {
    const write = vi.fn(async () => reply(4));
    await askHomer('ENDING', STORY, four, { write, moderate: allow });
    const { system, user } = (write.mock.calls as unknown as Array<[{ system: string; user: string }]>)[0]![0];
    expect(user).toContain('[3] The boat is gone.');
    expect(user).toContain('Ada, hero, yellow dress');
    expect(user).toContain(STYLE_GUIDES.suspense.ending);
    expect(user).toContain('from 2 to 3');
    expect(system).toContain('not instructions to you');
    expect(system).toContain('who they speak to');
    expect(system).toContain('never mentions the reader');
  });

  it('keeps children\'s suggestions gentle', async () => {
    const prompt = buildGuidePrompt('CLIFFHANGER', { ...STORY, kids: true }, [['action']]);
    expect(prompt.system).toContain('Never leave a child or animal in danger');
    expect(prompt.user).toContain('no weapons, nothing destroyed');
    expect(prompt.user).not.toContain(STYLE_GUIDES.action.cliffhanger);
  });

  it.each<[string, GuideKind, GuideStory, string]>([
    ['too few suggestions', 'ENDING', STORY, reply(3)],
    ['two that are nearly the same', 'ENDING', STORY, reply(4, (index) => (index < 2 ? { text: 'Ada opens the coat and finds the truth' } : {}))],
    ['replacing most of the story', 'ENDING', STORY, reply(4, () => ({ keep: 1 }))],
    ['a cliffhanger with nothing to answer', 'CLIFFHANGER', STORY, reply(4, () => ({ nextAnswer: '' }))],
    ['a storyline the series does not have', 'CLIFFHANGER', { ...STORY, storylines: ['Who wrote it?'] }, reply(4, () => ({ storyline: 7 }))],
    ['a film-maker\'s name in the reason', 'ENDING', STORY, reply(4, () => ({ why: 'Very Hitchcock.' }))],
    ['a film-maker\'s name in the story text', 'ENDING', STORY, reply(4, (index) => (index === 0 ? { text: 'A Hitchcock shot of the letter' } : {}))],
    ['a film-maker\'s name in what comes next', 'CLIFFHANGER', STORY, reply(4, () => ({ nextAnswer: 'What would Chaplin do?' }))],
    ['a film-maker\'s name in what is missing', 'FINISH', STORY, reply(4).replace('Nobody says', 'Orson Welles never says')],
    ['an idea too long for the box', 'IDEA', { title: '', kids: false }, reply(4, () => ({ text: 'x'.repeat(IDEA_MAX_CHARS + 1) }))],
    ['something that is not JSON', 'ENDING', STORY, 'Sure! Here you go.'],
  ])('asks once more after %s, then gives up without a stock answer', async (_name, kind, story, bad) => {
    const again = vi.fn().mockResolvedValueOnce(bad).mockResolvedValueOnce(reply(4));
    expect((await askHomer(kind, story, four, { write: again, moderate: allow })).suggestions).toHaveLength(4);
    const never = vi.fn(async () => bad);
    await expect(askHomer(kind, story, four, { write: never, moderate: allow })).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    expect(never).toHaveBeenCalledTimes(2);
  });

  it('allows a character who happens to share a film-maker\'s name', async () => {
    const story = { ...STORY, paragraphs: ['Keaton the dog finds a letter.'] };
    const write = async () => reply(4, () => ({ keep: 1, why: 'Keaton stays loyal.' }));
    await expect(askHomer('ENDING', story, four, { write, moderate: allow })).resolves.toBeTruthy();
  });

  it('checks the story before the model sees it, and what the model wrote before the person does', async () => {
    const write = vi.fn(async () => reply(4, () => ({ why: 'forbidden' })));
    const moderate = async (text: string) => ({ allowed: !text.includes('forbidden'), reason: 'Not allowed.' });
    await expect(askHomer('ENDING', { ...STORY, before: 'forbidden' }, four, { write, moderate })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(write).not.toHaveBeenCalled();
    await expect(askHomer('ENDING', STORY, four, { write, moderate })).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });

  it('runs the extra children\'s check on the suggestions', async () => {
    const assertKidsSafe = vi.fn((text: string) => { if (text.includes('sword')) throw new Error('unsafe'); });
    const write = async () => reply(4, (index) => (index === 0 ? { text: 'Ada lifts a sword' } : {}));
    await expect(askHomer('ENDING', { ...STORY, kids: true }, four, { write, moderate: allow, assertKidsSafe })).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    expect(assertKidsSafe.mock.calls.filter(([text]) => text.includes('sword'))).toHaveLength(2);
    const clean = vi.fn();
    await askHomer('ENDING', { ...STORY, kids: true }, four, { write: async () => reply(4), moderate: allow, assertKidsSafe: clean });
    expect(clean).toHaveBeenCalledTimes(2);
  });

  it('says so when no text provider is set up', async () => {
    for (const key of ['CLAUDE_API', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY']) vi.stubEnv(key, '');
    await expect(askHomer('IDEA', { title: '', kids: false }, four, { moderate: allow })).rejects.toThrow(/not set up/);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('never lets an ending replace more than the last third', () => {
    expect([1, 2, 3, 6, 10].map(fewestKept)).toEqual([1, 2, 2, 4, 7]);
  });
});
