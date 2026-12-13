import { describe, expect, it, vi } from 'vitest';
import { MAX_NARRATION_CHARS, applyNarrationUrls, narrationText, scenesNeedingNarration, synthesizeSpeech } from '../tts';

/**
 * Narration synthesis (2026-12-13).
 *
 * The assertions are about the request the provider receives and the guards that keep a silent film from being billed as a
 * narrated one: whitespace is not narration, over-long text is cut rather than rejected by the endpoint, and an empty
 * response is a failure rather than a zero-length audio file.
 */

const ENV = { OPENAI_API_KEY: 'sk-test', OPENAI_BASE_URL: 'https://api.openai.test/v1' };

function audioResponse(bytes = 64) {
  return new Response(new Uint8Array(bytes), { status: 200, headers: { 'content-type': 'audio/mpeg' } });
}

describe('narrationText', () => {
  it('collapses whitespace and trims', () => {
    expect(narrationText('  A dog\n\n goes   to school ')).toBe('A dog goes to school');
  });

  it('treats whitespace as no narration', () => {
    expect(narrationText('   \n\t ')).toBeNull();
    expect(narrationText(null)).toBeNull();
  });

  it('cuts rather than sending more than the endpoint accepts', () => {
    const result = narrationText('a'.repeat(MAX_NARRATION_CHARS + 500));
    expect(result).toHaveLength(MAX_NARRATION_CHARS);
  });
});

describe('synthesizeSpeech', () => {
  it('sends the text, voice and model the provider expects', async () => {
    let body: any;
    let url = '';
    const fetchImpl = vi.fn(async (target: any, init: any) => {
      url = String(target);
      body = JSON.parse(init.body);
      return audioResponse();
    });

    const result = await synthesizeSpeech({ text: 'Once upon a time.', voice: 'verse', model: 'tts-test' }, { fetchImpl, env: ENV });

    expect(url).toBe('https://api.openai.test/v1/audio/speech');
    expect(body).toEqual({ model: 'tts-test', voice: 'verse', input: 'Once upon a time.', response_format: 'mp3' });
    expect(result.contentType).toBe('audio/mpeg');
    expect(result.audio.length).toBe(64);
    expect(result.model).toBe('tts-test');
    expect(result.voice).toBe('verse');
  });

  it('defaults the model and voice', async () => {
    let body: any;
    const fetchImpl = vi.fn(async (_url: any, init: any) => {
      body = JSON.parse(init.body);
      return audioResponse();
    });
    const result = await synthesizeSpeech({ text: 'Hello.' }, { fetchImpl, env: ENV });
    expect(body.model).toBe('gpt-4o-mini-tts');
    expect(body.voice).toBe('alloy');
    expect(result.voice).toBe('alloy');
  });

  it('refuses empty narration instead of paying for silence', async () => {
    const fetchImpl = vi.fn();
    await expect(synthesizeSpeech({ text: '   ' }, { fetchImpl, env: ENV })).rejects.toThrow(/Nothing to narrate/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('says what is missing when there is no key', async () => {
    await expect(synthesizeSpeech({ text: 'Hello.' }, { fetchImpl: vi.fn(), env: {} })).rejects.toThrow(/OPENAI_API_KEY/);
  });

  it('surfaces the provider’s status rather than returning a stub', async () => {
    const fetchImpl = vi.fn(async () => new Response('model not found', { status: 404 }));
    await expect(synthesizeSpeech({ text: 'Hello.' }, { fetchImpl, env: ENV })).rejects.toThrow(/404.*model not found/s);
  });

  it('treats an empty body as a failure', async () => {
    const fetchImpl = vi.fn(async () => audioResponse(0));
    await expect(synthesizeSpeech({ text: 'Hello.' }, { fetchImpl, env: ENV })).rejects.toThrow(/no audio/);
  });
});

describe('scenesNeedingNarration', () => {
  const plan = {
    scenes: [
      { sceneId: 'S1', narration: 'A dog waits at the fence.' },
      { sceneId: 'S2', narration: '   ' },
      { sceneId: 'S3', narration: 'He follows the bell.', narrationUrl: 'https://cdn/s3.mp3' },
      { sceneId: 'S4' },
    ],
  };

  it('lists only scenes with text and no audio yet', () => {
    expect(scenesNeedingNarration(plan)).toEqual(['S1']);
  });
});

describe('applyNarrationUrls', () => {
  it('attaches the URLs it was given and leaves everything else alone', () => {
    const plan = {
      scenes: [
        { sceneId: 'S1', narration: 'one', title: 'First' },
        { sceneId: 'S2', narration: 'two', title: 'Second' },
      ],
      totalRuntimeSeconds: 32,
    };
    const result = applyNarrationUrls(plan, { S2: 'https://cdn/s2.mp3' } as Record<string, string>);
    expect(result.scenes[0]).toEqual(plan.scenes[0]);
    expect(result.scenes[1]).toEqual({ sceneId: 'S2', narration: 'two', title: 'Second', narrationUrl: 'https://cdn/s2.mp3' });
    expect(result.totalRuntimeSeconds).toBe(32);
  });
});