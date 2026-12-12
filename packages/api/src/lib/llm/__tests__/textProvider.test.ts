import { describe, expect, it, vi } from 'vitest';
import {
  completeText,
  textGenerationConfigured,
  textProviders,
  openaiModel,
  anthropicModel,
} from '../textProvider';

/**
 * The shared text surface (2026-12-12).
 *
 * These tests exist because the failure they prevent was real: three modules each called Anthropic directly, the key
 * expired, and every model-backed feature went dark at once while a working OpenAI key sat in the environment. What must
 * hold is not "Anthropic works" but "a configured provider that answers is used, a failing one falls through, and the
 * reason each provider was skipped is not swallowed".
 */

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const ANTHROPIC_OK = { content: [{ type: 'text', text: 'from anthropic' }] };
const OPENAI_OK = { choices: [{ message: { content: 'from openai' } }] };

const request = {
  system: 'You are a director.',
  messages: [{ role: 'user' as const, content: 'Write scene 1.' }],
  maxTokens: 4000,
  temperature: 0.7,
};

describe('provider selection', () => {
  it('lists only configured providers, in the requested order', () => {
    expect(textProviders({})).toEqual([]);
    expect(textProviders({ CLAUDE_API: 'k' })).toEqual(['anthropic']);
    expect(textProviders({ OPENAI_API_KEY: 'k' })).toEqual(['openai']);
    expect(textProviders({ CLAUDE_API: 'c', OPENAI_API_KEY: 'o' })).toEqual(['anthropic', 'openai']);
    expect(textProviders({ CLAUDE_API: 'c', OPENAI_API_KEY: 'o', LLM_PROVIDER_ORDER: 'openai,anthropic' })).toEqual([
      'openai',
      'anthropic',
    ]);
    // A provider named in the order but without a key is skipped rather than attempted.
    expect(textProviders({ OPENAI_API_KEY: 'o', LLM_PROVIDER_ORDER: 'anthropic,openai' })).toEqual(['openai']);
  });

  it('textGenerationConfigured is true for either provider alone', () => {
    expect(textGenerationConfigured({})).toBe(false);
    expect(textGenerationConfigured({ CLAUDE_API: 'k' })).toBe(true);
    expect(textGenerationConfigured({ OPENAI_API_KEY: 'k' })).toBe(true);
  });

  it('keeps provider-specific model defaults and overrides', () => {
    expect(anthropicModel({})).toBe('claude-sonnet-4-5-20250929');
    expect(anthropicModel({}, 'claude-x')).toBe('claude-x');
    expect(anthropicModel({ CLAUDE_STORY_MODEL: 'claude-story' })).toBe('claude-story');
    expect(openaiModel({})).toBe('gpt-4o-mini');
    expect(openaiModel({ OPENAI_TEXT_MODEL: 'gpt-4o' })).toBe('gpt-4o');
  });
});

describe('completeText', () => {
  it('uses Anthropic first and sends the system prompt with the messages', async () => {
    const calls: Array<{ url: string; body: any }> = [];
    const fetchImpl = vi.fn(async (url: any, init: any) => {
      calls.push({ url: String(url), body: JSON.parse(init.body) });
      return jsonResponse(ANTHROPIC_OK);
    });

    const result = await completeText({ env: { CLAUDE_API: 'k', OPENAI_API_KEY: 'o' }, fetchImpl }, request);

    expect(result).toEqual({ text: 'from anthropic', provider: 'anthropic', model: 'claude-sonnet-4-5-20250929' });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('api.anthropic.com/v1/messages');
    expect(calls[0].body.system).toBe(request.system);
    expect(calls[0].body.messages).toEqual(request.messages);
    expect(calls[0].body.max_tokens).toBe(4000);
  });

  it('falls through to OpenAI when Anthropic rejects the key', async () => {
    const seen: string[] = [];
    const fetchImpl = vi.fn(async (url: any) => {
      seen.push(String(url));
      if (String(url).includes('anthropic')) return jsonResponse({ error: { message: 'invalid x-api-key' } }, 401);
      return jsonResponse(OPENAI_OK);
    });

    const result = await completeText({ env: { CLAUDE_API: 'expired', OPENAI_API_KEY: 'o' }, fetchImpl }, request);

    expect(result).toEqual({ text: 'from openai', provider: 'openai', model: 'gpt-4o-mini' });
    expect(seen).toHaveLength(2);
    expect(seen[1]).toContain('api.openai.com/v1/chat/completions');
  });

  it('sends the system prompt as the first chat message and keeps assistant turns', async () => {
    let body: any;
    const fetchImpl = vi.fn(async (_url: any, init: any) => {
      body = JSON.parse(init.body);
      return jsonResponse(OPENAI_OK);
    });

    await completeText(
      { env: { OPENAI_API_KEY: 'o' }, fetchImpl },
      {
        system: 'System rules',
        messages: [
          { role: 'user', content: 'First' },
          { role: 'assistant', content: 'Reply' },
          { role: 'user', content: 'Second' },
        ],
        maxTokens: 100,
      },
    );

    expect(body.messages[0]).toEqual({ role: 'system', content: 'System rules' });
    expect(body.messages.slice(1)).toEqual([
      { role: 'user', content: 'First' },
      { role: 'assistant', content: 'Reply' },
      { role: 'user', content: 'Second' },
    ]);
    expect(body.max_tokens).toBe(100);
  });

  it('uses max_completion_tokens for models that reject max_tokens', async () => {
    let body: any;
    const fetchImpl = vi.fn(async (_url: any, init: any) => {
      body = JSON.parse(init.body);
      return jsonResponse(OPENAI_OK);
    });

    await completeText({ env: { OPENAI_API_KEY: 'o', OPENAI_TEXT_MODEL: 'gpt-5' }, fetchImpl }, request);

    expect(body.max_completion_tokens).toBe(4000);
    expect(body.max_tokens).toBeUndefined();
  });

  it('names every provider when all of them fail', async () => {
    const fetchImpl = vi.fn(async (url: any) => {
      if (String(url).includes('anthropic')) return jsonResponse({}, 401);
      return jsonResponse({}, 429);
    });

    await expect(
      completeText({ env: { CLAUDE_API: 'c', OPENAI_API_KEY: 'o' }, fetchImpl }, request),
    ).rejects.toThrow(/All text providers failed.*anthropic: 401.*openai: 429/s);
  });

  it('says what to configure when nothing is', async () => {
    const fetchImpl = vi.fn();
    await expect(completeText({ env: {}, fetchImpl }, request)).rejects.toThrow(/CLAUDE_API.*OPENAI_API_KEY/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('treats an empty reply as a provider failure, not an answer', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ choices: [{ message: { content: '   ' } }] }));
    await expect(completeText({ env: { OPENAI_API_KEY: 'o' }, fetchImpl }, request)).rejects.toThrow(/All text providers failed/);
  });
});
