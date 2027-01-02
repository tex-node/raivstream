import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/** The guide is on the page only when the server says it is switched on. */

const answer = vi.hoisted(() => ({ enabled: undefined as boolean | undefined, asked: [] as string[] }));

vi.mock('@/lib/r16', () => ({ useR16: () => false }));
vi.mock('@/lib/trpc', () => {
  const procedure = (name: string) => ({
    useQuery: () => { answer.asked.push(name); return { data: name === 'enabled' ? answer.enabled : undefined, isSuccess: false }; },
    useMutation: () => ({ mutate: () => undefined, reset: () => undefined, isPending: false, error: null, data: undefined }),
  });
  return { trpc: { useUtils: () => ({}), storyGuide: new Proxy({}, { get: (_target, name) => procedure(String(name)) }) } };
});

// The project's JSX setting compiles to React.createElement in these tests.
beforeAll(() => { (globalThis as { React?: typeof React }).React = React; });

async function page(enabled: boolean | undefined) {
  answer.enabled = enabled;
  answer.asked = [];
  const { StoryGuide } = await import('../StoryGuide');
  return renderToStaticMarkup(React.createElement(StoryGuide, { kinds: ['IDEA'], note: 'A note', className: 'box' }));
}

describe('the story guide on the page', () => {
  it.each([false, undefined])('shows nothing and asks for nothing else when the answer is %s', async (enabled) => {
    expect(await page(enabled)).toBe('');
    expect(answer.asked).toEqual(['enabled']);
  });

  it('appears when it is switched on', async () => {
    const html = await page(true);
    expect(html).toContain('Homer, your story guide');
    expect(html).toContain('Give me ideas');
    expect(html).toContain('A note');
  });
});
