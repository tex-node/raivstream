/**
 * Text-provider probe — "does the configured model still answer?" in one command (2026-12-12).
 *
 * WHY THIS EXISTS. Two failures today were invisible by construction:
 *
 *   1. The Claude key expired. Every caller fell through to OpenAI, so the product looked healthy while the Claude path was
 *      dead — the fallback is the reason nobody noticed.
 *   2. `claude-sonnet-4-5` was retired (404 on 2026-11-30) after we installed a working key. Same shape: OpenAI answered,
 *      the story came back, and only a probe would have said "the model you configured no longer exists".
 *
 * Both are one call each to detect, so this script makes that one call: it asks every configured provider to answer, prints
 * which one did, and — for Anthropic — checks the configured model ids against `/v1/models` so a retirement is named before
 * a user discovers it as "the story is a bit different today".
 *
 * COST. Two or three tiny requests (≤16 output tokens each), well under a cent.
 *
 * USAGE
 *   pnpm llm:probe            # prints what it would check, exits 0
 *   pnpm llm:probe --confirm  # actually calls the providers
 *
 * Reads `.env` and `apps/web/.env.local` (the same two files the web app and workers use) without overriding anything
 * already set in the shell.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ANTHROPIC_DEFAULT_MODEL,
  completeText,
  textProviders,
  anthropicKey,
  openaiModel,
  type TextProviderId,
} from '../packages/api/src/lib/llm/textProvider';

const CONFIRMED = process.argv.includes('--confirm');
const ENV_FILES = ['apps/web/.env.local', '.env'];

function loadEnvFiles() {
  let loaded = 0;
  for (const file of ENV_FILES) {
    try {
      const text = readFileSync(resolve(process.cwd(), file), 'utf8');
      for (const line of text.split(/\r?\n/)) {
        const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
        if (!match) continue;
        if (process.env[match[1]] !== undefined) continue;
        process.env[match[1]] = match[2].replace(/^"(.*)"$/, '$1');
        loaded += 1;
      }
    } catch {
      // A missing env file is normal on a workstation; the shell may hold the values.
    }
  }
  return loaded;
}

async function listAnthropicModels(key: string): Promise<string[] | null> {
  try {
    const response = await fetch(`${process.env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com'}/v1/models`, {
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      console.log(`  ! /v1/models returned ${response.status}: ${(await response.text()).slice(0, 160)}`);
      return null;
    }
    const payload = (await response.json()) as { data?: Array<{ id: string }> };
    return (payload.data ?? []).map((model) => model.id);
  } catch (error) {
    console.log(`  ! /v1/models failed: ${String((error as Error)?.message ?? error).slice(0, 160)}`);
    return null;
  }
}

async function probe(provider: TextProviderId) {
  const started = Date.now();
  try {
    const result = await completeText(
      { env: { ...process.env, LLM_PROVIDER_ORDER: provider } as NodeJS.ProcessEnv },
      { system: 'You are terse.', messages: [{ role: 'user', content: 'Reply with the single word: ok' }], maxTokens: 16, temperature: 0 },
    );
    console.log(`  ✓ ${provider}: answered as ${result.model} in ${Date.now() - started} ms — ${JSON.stringify(result.text.trim().slice(0, 24))}`);
    return true;
  } catch (error) {
    console.log(`  ✗ ${provider}: ${String((error as Error)?.message ?? error).slice(0, 240)}`);
    return false;
  }
}

(async () => {
  const loaded = loadEnvFiles();
  const providers = textProviders(process.env);
  const anthropic = anthropicKey(process.env);

  console.log(`env files: ${loaded} values loaded from ${ENV_FILES.join(', ')}`);
  console.log(`providers: ${providers.join(',') || '(none configured)'}`);

  if (anthropic) {
    const storyModel = process.env.CLAUDE_STORY_MODEL ?? ANTHROPIC_DEFAULT_MODEL;
    const directorModel = process.env.CLAUDE_DIRECTOR_MODEL ?? storyModel;
    console.log(`anthropic models: story=${storyModel} director=${directorModel} (default ${ANTHROPIC_DEFAULT_MODEL})`);

    if (CONFIRMED) {
      const available = await listAnthropicModels(anthropic);
      if (available) {
        for (const [label, model] of [['story', storyModel], ['director', directorModel]] as const) {
          const known = available.includes(model);
          console.log(`  ${known ? '✓' : '✗'} ${label} model ${model} ${known ? 'is available' : 'is NOT in /v1/models — retired?'}`);
          if (!known) console.log(`      available: ${available.slice(0, 8).join(', ')}`);
        }
      }
    }
  }

  if (!providers.length) {
    console.error('\nNo provider is configured. Set CLAUDE_API / ANTHROPIC_API_KEY or OPENAI_API_KEY.');
    process.exit(1);
  }

  console.log(`openai model: ${openaiModel(process.env)}`);

  if (!CONFIRMED) {
    console.log('\nDry run — nothing called. Re-run with --confirm to ask each provider to answer.');
    return;
  }

  console.log('\nasking each configured provider:');
  const results = [];
  for (const provider of providers) results.push(await probe(provider));

  const anthropicWorks = providers.includes('anthropic') ? results[providers.indexOf('anthropic')] : null;
  if (anthropicWorks === false && providers.length > 1) {
    console.log('\nAnthropic is configured but did not answer — calls are being served by the fallback.');
    process.exit(1);
  }
  console.log('\nok');
})().catch((error) => {
  console.error('probe failed:', String((error as Error)?.message ?? error));
  process.exit(1);
});
