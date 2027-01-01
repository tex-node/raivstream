import { afterEach, expect, it, vi } from 'vitest';

const submit = vi.hoisted(() => vi.fn(async (_input: { imageUrls: string[] }) => 'job'));
vi.mock('../falFlux2Edit', () => ({ submitFalFlux2Edit: submit, getFalFlux2EditStatus: vi.fn(), cancelFalFlux2Edit: vi.fn() }));

import { submitGenerationJob } from '../index';

afterEach(() => vi.unstubAllEnvs());

it('opens private cast photos only as they are handed to the provider', async () => {
  for (const [name, value] of Object.entries({
    R2_ENDPOINT: 'https://account.r2.cloudflarestorage.com', R2_ACCESS_KEY_ID: 'test', R2_SECRET_ACCESS_KEY: 'test',
    R2_BUCKET_NAME: 'public', R2_PRIVATE_BUCKET_NAME: 'private',
  })) vi.stubEnv(name, value);
  const photo = 'raiv-private:///generation-pictures/u1/me.jpg';
  await submitGenerationJob({ model: 'FLUX2_EDIT', prompt: 'a scene', aspectRatio: '9:16', imageUrls: [photo, 'https://cdn/a.png'] });
  const [opened, ordinary] = submit.mock.calls[0]![0].imageUrls;
  expect(opened).toMatch(/^https:.*me\.jpg.*X-Amz-Expires=7200/);
  expect(ordinary).toBe('https://cdn/a.png');
});
