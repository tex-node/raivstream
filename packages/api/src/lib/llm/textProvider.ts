/**
 * One text-completion surface for every model-backed feature (2026-12-12).
 *
 * Why this exists. Three modules — the story narrative engine, the Director, and Homer's interpreter — each called Anthropic
 * directly with their own fetch, their own header, and their own response parsing. When the Claude key expired, all three
 * stopped at once, and there was no way to run them on another provider without editing three call sites. This is that
 * surface: same request shape for everyone, an ordered provider list, and a fallback that is a configuration value rather
 * than a code change.
 *
 * Order is `LLM_PROVIDER_ORDER` (default `anthropic,openai`), filtered to providers that actually have a key. A provider
 * failure moves to the next one; only when every configured provider fails does the call throw, and the message names each
 * provider's error so a fallback never hides why the preferred provider was skipped.
 *
 * The callers keep their own prompts and parsing. This module only knows how to ask a model for text.
 */
import { defaultSpendGuard, priceUsdForUsage, type SpendGuard } from './spendGuard';

export type TextRole = 'user' | 'assistant';
export type TextProviderId = 'anthropic' | 'openai';

export interface TextMessage {
  role: TextRole;
  content: string;
}

export interface TextCompletionRequest {
  system: string;
  messages: TextMessage[];
  maxTokens: number;
  temperature?: number;
  /** Anthropic-only model override; OpenAI uses `OPENAI_TEXT_MODEL`. */
  anthropicModel?: string;
  /** Per-attempt deadline. Defaults to 60 s. */
  timeoutMs?: number;
}

export interface TextCompletionResult {
  text: string;
  provider: TextProviderId;
  model: string;
}

export interface TextProviderDeps {
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  /** Spend guard for the Anthropic provider; defaults to the process-wide one. */
  spendGuard?: SpendGuard;
}

export const ANTHROPIC_VERSION = '2023-06-01';
/**
 * Current Sonnet line. Bump this when Anthropic retires a model: `claude-sonnet-4-5` began returning
 * `404 not_found_error ... retired on 2026-11-30`, and because every caller falls through to OpenAI, a retired default is
 * invisible — it just quietly costs the Claude path. `pnpm llm:probe --confirm` answers "does the configured model answer"
 * in one call.
 */
export const ANTHROPIC_DEFAULT_MODEL = 'claude-sonnet-5-5';
const OPENAI_DEFAULT_MODEL = 'gpt-4o-mini';
const DEFAULT_TIMEOUT_MS = 60_000;

export function anthropicKey(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.CLAUDE_API ?? env.ANTHROPIC_API_KEY;
}

export function openaiKey(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.OPENAI_API_KEY;
}

/** Providers that have a key, in the order `LLM_PROVIDER_ORDER` asks for (default: anthropic, then openai). */
export function textProviders(env: NodeJS.ProcessEnv = process.env): TextProviderId[] {
  const requested = (env.LLM_PROVIDER_ORDER ?? 'anthropic,openai')
    .split(',')
    .map((id) => id.trim().toLowerCase())
    .filter(Boolean) as TextProviderId[];
  const configured: TextProviderId[] = [];
  for (const id of requested) {
    if (id === 'anthropic' && anthropicKey(env)) configured.push('anthropic');
    else if (id === 'openai' && openaiKey(env)) configured.push('openai');
  }
  return configured;
}

/** True when at least one text provider is configured. Features gate on this, not on a single vendor. */
export function textGenerationConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return textProviders(env).length > 0;
}

export function anthropicModel(env: NodeJS.ProcessEnv, override?: string): string {
  return override ?? env.CLAUDE_STORY_MODEL ?? env.CLAUDE_DIRECTOR_MODEL ?? ANTHROPIC_DEFAULT_MODEL;
}

export function openaiModel(env: NodeJS.ProcessEnv): string {
  return env.OPENAI_TEXT_MODEL ?? OPENAI_DEFAULT_MODEL;
}

/** Newer OpenAI reasoning models reject `max_tokens`; everything else rejects `max_completion_tokens`. */
function openAiTokenField(model: string): 'max_tokens' | 'max_completion_tokens' {
  return /^(o\d|gpt-5)/i.test(model) ? 'max_completion_tokens' : 'max_tokens';
}

async function callAnthropic(
  deps: TextProviderDeps & { env: NodeJS.ProcessEnv; fetchImpl: typeof fetch },
  request: TextCompletionRequest,
): Promise<TextCompletionResult> {
  const key = anthropicKey(deps.env);
  if (!key) throw new Error('anthropic: no key');
  const model = anthropicModel(deps.env, request.anthropicModel);
  const url = `${deps.env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com'}/v1/messages`;
  const guard = (deps as TextProviderDeps).spendGuard ?? defaultSpendGuard();

  // The guard runs before the call, not after: over budget, this provider refuses and `completeText` moves to the next one,
  // so the features keep working on a cheaper provider instead of spending past the ceiling.
  await guard.check();

  /** Bill what was actually produced, including a 200 whose thinking consumed the budget and is therefore paid for. */
  const recordUsage = async (payload: { usage?: Parameters<typeof priceUsdForUsage>[0] }) => {
    await guard.record(priceUsdForUsage(payload.usage ?? {}, deps.env)).catch((error) => {
      console.warn(`[llm] spend guard could not record usage: ${String((error as Error)?.message ?? error).slice(0, 120)}`);
    });
  };

  const send = (includeTemperature: boolean, maxTokens = request.maxTokens) =>
    deps.fetchImpl(url, {
      method: 'POST',
      signal: AbortSignal.timeout(request.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      headers: {
        'x-api-key': key,
        'anthropic-version': ANTHROPIC_VERSION,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        ...(includeTemperature && request.temperature !== undefined ? { temperature: request.temperature } : {}),
        system: request.system,
        messages: request.messages,
      }),
    });

  let response = await send(true);
  let detail = '';

  if (!response.ok) {
    detail = await response.text().catch(() => '');
    // Claude 5.x rejects `temperature` outright (`invalid_request_error: temperature is deprecated for this model`).
    // Callers still pass one for determinism on models that accept it, so retry once without it rather than making every
    // caller model-aware. Anything else (retired model, bad key, rate limit) keeps failing so it stays visible.
    if (response.status === 400 && /temperature/i.test(detail) && /deprecat/i.test(detail) && request.temperature !== undefined) {
      response = await send(false);
      detail = response.ok ? '' : await response.text().catch(() => '');
    }
  }

  if (!response.ok) {
    throw new Error(`anthropic: ${response.status}${detail ? ` ${detail.slice(0, 200)}` : ''}`);
  }

  let payload = (await response.json()) as {
    content?: Array<{ type: string; text?: string }>;
    stop_reason?: string;
    usage?: Parameters<typeof priceUsdForUsage>[0];
  };
  await recordUsage(payload);
  let text = textFrom(payload);

  // Claude 5.x spends part of `max_tokens` on `thinking` blocks before writing any text. A caller that sized the budget for
  // text alone (the Director derives it from a character ceiling) can therefore get a technically successful response with
  // no text at all. A budget is only a cap — billing follows the tokens actually produced — so retrying with double the
  // room is free when unused and the difference between a prompt and "empty response" when not.
  if (!text.trim() && payload.stop_reason === 'max_tokens') {
    response = await send(true, Math.min(request.maxTokens * 2, 32_000));
    if (!response.ok) {
      detail = await response.text().catch(() => '');
      throw new Error(`anthropic: ${response.status}${detail ? ` ${detail.slice(0, 200)}` : ''}`);
    }
    payload = (await response.json()) as typeof payload;
    await recordUsage(payload);
    text = textFrom(payload);
  }

  if (!text.trim()) {
    const blockTypes = (payload.content ?? []).map((block) => block.type).join(',') || 'none';
    throw new Error(`anthropic: no text (stop_reason=${payload.stop_reason ?? 'unknown'}, blocks=${blockTypes})`);
  }
  return { text, provider: 'anthropic', model };
}

function textFrom(payload: { content?: Array<{ type: string; text?: string }> }) {
  return (payload.content ?? [])
    .filter((block) => block.type === 'text')
    .map((block) => block.text ?? '')
    .join('');
}

async function callOpenAi(
  deps: TextProviderDeps & { env: NodeJS.ProcessEnv; fetchImpl: typeof fetch },
  request: TextCompletionRequest,
): Promise<TextCompletionResult> {
  const key = openaiKey(deps.env);
  if (!key) throw new Error('openai: no key');
  const model = openaiModel(deps.env);

  const response = await deps.fetchImpl(`${deps.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1'}/chat/completions`, {
    method: 'POST',
    signal: AbortSignal.timeout(request.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    headers: {
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model,
      [openAiTokenField(model)]: request.maxTokens,
      ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
      messages: [
        ...(request.system ? [{ role: 'system' as const, content: request.system }] : []),
        ...request.messages.map((message) => ({ role: message.role, content: message.content })),
      ],
    }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`openai: ${response.status}${detail ? ` ${detail.slice(0, 200)}` : ''}`);
  }

  const payload = (await response.json()) as { choices?: Array<{ message?: { content?: string | null } }> };
  const text = payload.choices?.[0]?.message?.content ?? '';
  if (!text.trim()) throw new Error('openai: empty response');
  return { text, provider: 'openai', model };
}

/**
 * Ask the first configured provider that answers. Throws only when every configured provider failed, naming each one.
 */
export async function completeText(
  deps: TextProviderDeps,
  request: TextCompletionRequest,
): Promise<TextCompletionResult> {
  const env = deps.env ?? process.env;
  const resolved: TextProviderDeps & { env: NodeJS.ProcessEnv; fetchImpl: typeof fetch } = {
    env,
    fetchImpl: deps.fetchImpl ?? globalThis.fetch,
    spendGuard: deps.spendGuard,
  };
  const providers = textProviders(env);
  if (providers.length === 0) {
    throw new Error('No text provider is configured (set CLAUDE_API / ANTHROPIC_API_KEY or OPENAI_API_KEY)');
  }

  const failures: string[] = [];
  for (const provider of providers) {
    try {
      return provider === 'anthropic' ? await callAnthropic(resolved, request) : await callOpenAi(resolved, request);
    } catch (error) {
      failures.push(String((error as Error)?.message ?? error));
    }
  }
  throw new Error(`All text providers failed — ${failures.join('; ')}`);
}
