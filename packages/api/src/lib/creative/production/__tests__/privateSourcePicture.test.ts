import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const submit = vi.hoisted(() => vi.fn(async (_: { seedImageUrl?: string }) => ({ providerJobId: 'j', outputUrl: 'https://provider.test/out' })));
vi.mock('../../../generators', () => ({ submitGenerationJob: submit, pollJobStatus: vi.fn() }));
vi.mock('../../../promptModeration', () => ({ moderatePrompt: vi.fn(async () => ({ allowed: true })), moderationRejectMessage: vi.fn() }));
vi.mock('../../../r2', async (original) => ({ ...(await original<typeof import('../../../r2')>()), mirrorUrlToR2: vi.fn(async () => 'https://cdn.test/out') }));

import { generateStill, generateVideo } from '../generationAdapter';

beforeEach(() => {
  for (const [name, value] of Object.entries({
    R2_ENDPOINT: 'https://account.r2.cloudflarestorage.com', R2_ACCESS_KEY_ID: 'test', R2_SECRET_ACCESS_KEY: 'test', R2_BUCKET_NAME: 'bucket', R2_PRIVATE_BUCKET_NAME: 'private-bucket',
  })) vi.stubEnv(name, value);
});
afterEach(() => vi.unstubAllEnvs());

it('New film gives the provider an expiring link to an uploaded picture, for stills and clips', async () => {
  const ref = 'raiv-private:///creative-projects/p1/sources/me.png';
  await generateStill({ kind: 'IMAGE', sceneId: 's1', prompt: 'a', aspectRatio: '9:16', sourceImageUrl: ref } as never, 'p1', 'a1');
  await generateVideo({ kind: 'VIDEO', sceneId: 's1', prompt: 'a', aspectRatio: '9:16', durationSeconds: 5 } as never, 'p1', 'a2', ref);
  expect(submit).toHaveBeenCalledTimes(2);
  for (const [input] of submit.mock.calls) expect(input.seedImageUrl).toMatch(/^https:\/\/.*private-bucket.*X-Amz-Expires=7200/);
});
