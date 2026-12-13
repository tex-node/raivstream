/**
 * Narration synthesis (10.1 narration, 2026-12-13).
 *
 * A long film is silent today. The plan already carries a `narration` string per scene (the planner writes one), and the
 * assembler already muxes a per-scene `audioUrl` when every scene has one — what was missing is the voice in between.
 *
 * This module is that step and nothing more: text in, audio bytes out, through an OpenAI-compatible speech endpoint (the
 * account already has `OPENAI_API_KEY`; no new provider decision, unlike the realtime path). The caller owns storage and
 * persistence.
 *
 * Why per scene: the assembler loops each scene's clip to the narration's duration, so narration has to arrive scene by
 * scene for the timeline to stay honest. One long track laid over a chaptered film would drift.
 */
export interface SpeechRequest {
  text: string;
  /** Provider voice id. Defaults to `SPEECH_VOICE` or `alloy`. */
  voice?: string;
  /** Defaults to `SPEECH_MODEL` or `gpt-4o-mini-tts`. */
  model?: string;
  timeoutMs?: number;
}

export interface SpeechDeps {
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
}

export interface SpeechResult {
  audio: Buffer;
  contentType: string;
  model: string;
  voice: string;
}

/** The speech endpoint rejects very long inputs; the planner's narration is a paragraph, so this is a guard, not a limit. */
export const MAX_NARRATION_CHARS = 4000;
const DEFAULT_VOICE = 'alloy';
const DEFAULT_MODEL = 'gpt-4o-mini-tts';
const DEFAULT_TIMEOUT_MS = 60_000;

/** Narration worth speaking: whitespace-only text would be billed and produce silence. */
export function narrationText(value: string | null | undefined): string | null {
  const text = (value ?? '').replace(/\s+/g, ' ').trim();
  if (text.length === 0) return null;
  return text.length > MAX_NARRATION_CHARS ? text.slice(0, MAX_NARRATION_CHARS) : text;
}

/** Scenes whose narration text has no audio yet — what a narration pass should synthesize. */
export function scenesNeedingNarration<T extends { scenes: Array<{ sceneId: string; narration?: string; narrationUrl?: string }> }>(plan: T): string[] {
  return plan.scenes
    .filter((scene) => Boolean(narrationText(scene.narration)) && !scene.narrationUrl)
    .map((scene) => scene.sceneId);
}

/** The plan with narration URLs attached; scenes keep their order and untouched fields. */
export function applyNarrationUrls<T extends { scenes: Array<{ sceneId: string; narrationUrl?: string }> }>(plan: T, urls: Record<string, string>): T {
  return {
    ...plan,
    scenes: plan.scenes.map((scene) => (urls[scene.sceneId] ? { ...scene, narrationUrl: urls[scene.sceneId] } : scene)),
  };
}

/** One scene's voice-over as MP3 bytes. Throws with the provider's status and detail on failure. */
export async function synthesizeSpeech(request: SpeechRequest, deps: SpeechDeps = {}): Promise<SpeechResult> {
  const env = deps.env ?? process.env;
  const doFetch = deps.fetchImpl ?? fetch;
  const key = env.OPENAI_API_KEY;
  if (!key) throw new Error('Narration needs OPENAI_API_KEY.');

  const text = narrationText(request.text);
  if (!text) throw new Error('Nothing to narrate.');

  const voice = request.voice ?? env.SPEECH_VOICE ?? DEFAULT_VOICE;
  const model = request.model ?? env.SPEECH_MODEL ?? DEFAULT_MODEL;

  const response = await doFetch(`${env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1'}/audio/speech`, {
    method: 'POST',
    signal: AbortSignal.timeout(request.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    headers: {
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ model, voice, input: text, response_format: 'mp3' }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Speech synthesis failed (${response.status})${detail ? `: ${detail.slice(0, 160)}` : ''}`);
  }

  const audio = Buffer.from(await response.arrayBuffer());
  if (audio.length === 0) throw new Error('Speech synthesis returned no audio.');
  return { audio, contentType: 'audio/mpeg', model, voice };
}
