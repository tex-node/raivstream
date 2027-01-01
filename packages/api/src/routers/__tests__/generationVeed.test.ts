import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DeleteObjectCommand, HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import * as creditsModule from '../../lib/credits';
import * as generatorsModule from '../../lib/generators';
import { __setVeedGateDepsForTests } from '../../lib/veedFabricSafety';
import { invalidatePrefix } from '../../lib/cache';
import { appRouter } from '../../index';

/**
 * D-076 — router wiring for VEED Fabric.
 *
 * The gate itself is unit-tested in lib/__tests__/veedFabricSafety.test.ts.
 * This file asserts what unit tests cannot: that `generation.create` actually
 * CALLS the gate, and that a rejection happens BEFORE money moves.
 *
 * The gate's I/O is substituted (image moderator, ffprobe) via the test seam, so
 * the real gate logic runs — mocking `gateVeedFabricInputs` wholesale would let
 * cases 2/3 pass even if the router stopped calling it.
 */

const IMAGE = 'https://cdn.test/presenter.png';
const AUDIO = 'https://cdn.test/voice.mp3';

function makePrisma() {
  const job = {
    id: 'job-1',
    userId: 'u1',
    model: 'VEED_FABRIC',
    prompt: 'Talking presenter video',
    status: 'QUEUED',
    outputUrl: null,
    creditsUsed: 0,
  };

  return {
    job,
    generationJob: {
      create: vi.fn(async () => ({ ...job })),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...job, ...data })),
      delete: vi.fn(async () => ({ ...job })),
    },
    creditBalance: {
      findUnique: vi.fn(async () => ({ balance: 1000 })),
    },
  };
}

function makeCtx(prisma: ReturnType<typeof makePrisma>) {
  return {
    prisma: prisma as never,
    userId: 'u1',
    user: {
      id: 'u1',
      email: 'a@b.test',
      username: 'tester',
      displayName: 'Tester',
      role: 'CREATOR' as const,
    },
  } as never;
}

function setupSpies() {
  return {
    deduct: vi.spyOn(creditsModule, 'deductCredits').mockResolvedValue(200),
    submit: vi.spyOn(generatorsModule, 'submitGenerationJob').mockResolvedValue({
      providerJobId: 'provider-1',
      outputUrl: undefined,
    } as never),
  };
}

let spies: ReturnType<typeof setupSpies>;

beforeEach(() => {
  vi.clearAllMocks();
  spies = setupSpies();
  __setVeedGateDepsForTests({
    moderateImage: vi.fn(async () => ({ verdict: 'allowed' as const })),
    probe: vi.fn(async () => 12),
    log: vi.fn(),
    transcribe: vi.fn(async () => 'hello world'),
    moderateText: vi.fn(async () => ({ allowed: true })),
  });
});

afterEach(() => {
  __setVeedGateDepsForTests(null);
  vi.restoreAllMocks();
});

describe('generation.create — VEED Fabric wiring', () => {
  it('1. happy path: gate passes, then charges, then submits (in that order)', async () => {
    const prisma = makePrisma();
    const caller = appRouter.createCaller(makeCtx(prisma));

    await caller.generation.create({
      model: 'VEED_FABRIC',
      seedImageUrl: IMAGE,
      audioUrl: AUDIO,
      consent: true,
      resolution: '720p',
    });

    expect(spies.deduct).toHaveBeenCalledTimes(1);
    expect(spies.submit).toHaveBeenCalledTimes(1);
    // Order is the contract: charging before the gate would be the bug.
    expect(spies.deduct.mock.invocationCallOrder[0]!).toBeLessThan(spies.submit.mock.invocationCallOrder[0]!);
  });

  it('2. missing consent rejects before any charge or provider call', async () => {
    const prisma = makePrisma();
    const caller = appRouter.createCaller(makeCtx(prisma));

    await expect(
      caller.generation.create({
        model: 'VEED_FABRIC',
        seedImageUrl: IMAGE,
        audioUrl: AUDIO,
        consent: false,
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    expect(spies.deduct).not.toHaveBeenCalled();
    expect(spies.submit).not.toHaveBeenCalled();
    // No orphan job row for a rejected request either.
    expect(prisma.generationJob.create).not.toHaveBeenCalled();
  });

  it('3. a flagged presenter image throws CONTENT_REJECTED with no charge and no provider call', async () => {
    __setVeedGateDepsForTests({
      moderateImage: vi.fn(async () => ({ verdict: 'flagged' as const, reason: 'violence', categories: ['violence'] })),
      probe: vi.fn(async () => 12),
      log: vi.fn(),
      transcribe: vi.fn(async () => 'hello world'),
      moderateText: vi.fn(async () => ({ allowed: true })),
    });

    const prisma = makePrisma();
    const caller = appRouter.createCaller(makeCtx(prisma));

    await expect(
      caller.generation.create({
        model: 'VEED_FABRIC',
        seedImageUrl: IMAGE,
        audioUrl: AUDIO,
        consent: true,
      }),
    ).rejects.toThrow(/CONTENT_REJECTED/);

    expect(spies.deduct).not.toHaveBeenCalled();
    expect(spies.submit).not.toHaveBeenCalled();
    expect(prisma.generationJob.create).not.toHaveBeenCalled();
  });

  it('4. FLUX2 is untouched by the Fabric gate (regression)', async () => {
    const prisma = makePrisma();
    const caller = appRouter.createCaller(makeCtx(prisma));

    await caller.generation.create({ model: 'FLUX2', prompt: 'a red fox' });

    expect(spies.deduct).toHaveBeenCalledTimes(1);
    expect(spies.submit).toHaveBeenCalledTimes(1);
  });
});

describe('generation.requestPictureUpload', () => {
  const send = vi.fn();
  beforeEach(() => {
    send.mockReset().mockImplementation(async () => ({ ContentLength: 1000 }));
    vi.spyOn(S3Client.prototype, 'send').mockImplementation(send);
    for (const [name, value] of Object.entries({
      R2_ENDPOINT: 'https://account.r2.cloudflarestorage.com', R2_ACCESS_KEY_ID: 'test', R2_SECRET_ACCESS_KEY: 'test', R2_BUCKET_NAME: 'bucket', R2_PRIVATE_BUCKET_NAME: 'private-bucket', R2_PUBLIC_URL: 'https://cdn.test',
    })) vi.stubEnv(name, value);
  });
  afterEach(() => vi.unstubAllEnvs());
  const caller = () => appRouter.createCaller(makeCtx(makePrisma()));

  it("gives a private reference inside the caller's own folder, never an address", async () => {
    const { uploadUrl, ref } = await caller().generation.requestPictureUpload({ contentType: 'image/png', fileSizeBytes: 1000 });
    expect(ref).toMatch(/^raiv-private:\/\/\/generation-pictures\/u1\/[\w-]+\.png$/);
    expect(uploadUrl).toContain('private-bucket');
    expect(uploadUrl).toContain('X-Amz-Signature=');
  });

  it('does the same for a recording, including under the name installed apps read', async () => {
    const upload = await caller().generation.requestAudioUpload({ filename: 'me.m4a', contentType: 'audio/mp4', fileSizeBytes: 1000 });
    expect(upload.ref).toMatch(/^raiv-private:\/\/\/avatar-audio\/u1\/[\w-]+\.m4a$/);
    expect(upload.publicUrl).toBe(upload.ref);
  });

  it('refuses the upload rather than using the public bucket when private storage is missing', async () => {
    for (const name of ['', 'bucket']) {
      vi.stubEnv('R2_PRIVATE_BUCKET_NAME', name);
      await expect(caller().generation.requestPictureUpload({ contentType: 'image/png', fileSizeBytes: 1000 })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    }
  });

  it('opens private files for the safety checks and the provider, and stores only the references', async () => {
    vi.stubEnv('VIDEO_PER_SECOND_PRICING', '');
    spies.submit.mockClear();
    const moderateImage = vi.fn(async (_: { url: string }) => ({ verdict: 'allowed' as const }));
    const probe = vi.fn(async (_: string) => 12);
    const transcribe = vi.fn(async (_: string) => 'hello world');
    __setVeedGateDepsForTests({ moderateImage: moderateImage as never, probe, log: vi.fn(), transcribe, moderateText: vi.fn(async () => ({ allowed: true })) });
    const prisma = makePrisma();
    const image = 'raiv-private:///generation-pictures/u1/me.png';
    const audio = 'raiv-private:///avatar-audio/u1/me.mp3';
    await appRouter.createCaller(makeCtx(prisma)).generation.create({ model: 'VEED_FABRIC', seedImageUrl: image, audioUrl: audio, consent: true });

    const sent = spies.submit.mock.calls[0]![0] as { seedImageUrl: string; audioUrl: string };
    for (const link of [moderateImage.mock.calls[0]![0].url, probe.mock.calls[0]![0], transcribe.mock.calls[0]![0], sent.seedImageUrl, sent.audioUrl]) {
      expect(link).toMatch(/^https:\/\/.*private-bucket.*X-Amz-Expires=7200/);
    }
    expect(prisma.generationJob.create).toHaveBeenCalledWith({ data: expect.objectContaining({ seedImageUrl: image, audioUrl: audio }) });
  });

  it("refuses somebody else's picture or recording", async () => {
    spies.submit.mockClear();
    const theirs = 'raiv-private:///avatar-audio/u2/them.mp3';
    await expect(caller().generation.avatarQuote({ audioUrl: theirs })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(caller().generation.create({ model: 'VEED_FABRIC', seedImageUrl: IMAGE, audioUrl: theirs, consent: true })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(caller().generation.create({ model: 'H3_MAX', prompt: 'she waves', seedImageUrl: 'raiv-private:///creative-projects/p9/sources/a.png' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(spies.submit).not.toHaveBeenCalled();
  });

  it('checks the file that arrived, not the size that was claimed, before any charge', async () => {
    spies.submit.mockClear();
    spies.deduct.mockClear();
    const mine = 'raiv-private:///generation-pictures/u1/me.png';
    const animate = () => caller().generation.create({ model: 'H3_MAX', prompt: 'she waves', seedImageUrl: mine });

    send.mockImplementation(async () => ({ ContentLength: 10 * 1024 * 1024 + 1 }));
    await expect(animate()).rejects.toThrow(/larger than 10 MB/);
    expect(send.mock.calls.map(([command]) => command.constructor)).toEqual([HeadObjectCommand, DeleteObjectCommand]);
    await expect(caller().generation.avatarQuote({ audioUrl: 'raiv-private:///avatar-audio/u1/me.mp3' })).rejects.toThrow(/larger than 10 MB/);

    send.mockImplementation(async () => { throw Object.assign(new Error('NotFound'), { $metadata: { httpStatusCode: 404 } }); });
    await expect(animate()).rejects.toThrow(/did not finish/);
    expect(spies.deduct).not.toHaveBeenCalled();
    expect(spies.submit).not.toHaveBeenCalled();
  });

  it('does not charge a retry whose photo has been deleted', async () => {
    spies.submit.mockClear();
    spies.deduct.mockClear();
    send.mockImplementation(async () => { throw Object.assign(new Error('NotFound'), { $metadata: { httpStatusCode: 404 } }); });
    const failed = { id: 'job-1', userId: 'u1', model: 'H3_MAX', status: 'FAILED', retryCount: 0, duration: 5, seedImageUrl: 'raiv-private:///generation-pictures/u1/me.png', audioUrl: null };
    const prisma = makePrisma();
    const updateMany = vi.fn();
    Object.assign(prisma.generationJob, { findFirst: vi.fn(async () => failed), updateMany });
    await expect(appRouter.createCaller(makeCtx(prisma)).generation.retry({ jobId: 'job-1' })).rejects.toThrow(/has been deleted/);
    expect(updateMany).not.toHaveBeenCalled();
    expect(spies.deduct).not.toHaveBeenCalled();
    expect(spies.submit).not.toHaveBeenCalled();
  });

  it('refuses other file types and files over 10 MB', async () => {
    await expect(caller().generation.requestPictureUpload({ contentType: 'image/svg+xml' as never, fileSizeBytes: 1000 })).rejects.toThrow();
    await expect(caller().generation.requestPictureUpload({ contentType: 'image/png', fileSizeBytes: 11 * 1024 * 1024 })).rejects.toThrow();
  });
});

describe('generation.create — per-second pricing path (production config)', () => {
  it('gates VEED_FABRIC before the per-second branch that returns early', async () => {
    // Production runs with VIDEO_PER_SECOND_PRICING on. That branch returns via
    // createWithReserveSettle BEFORE the main gate, so an unflagged gate here
    // means moderation never runs - which is exactly what shipped in #84..#89.
    vi.stubEnv('VIDEO_PER_SECOND_PRICING', '1');
    __setVeedGateDepsForTests({
      moderateImage: vi.fn(async () => ({ verdict: 'flagged' as const, reason: 'violence', categories: ['violence'] })),
      probe: vi.fn(async () => 12),
      log: vi.fn(),
      transcribe: vi.fn(async () => 'hello world'),
      moderateText: vi.fn(async () => ({ allowed: true })),
    });

    const prisma = makePrisma();
    const caller = appRouter.createCaller(makeCtx(prisma));

    await expect(
      caller.generation.create({
        model: 'VEED_FABRIC',
        seedImageUrl: IMAGE,
        audioUrl: AUDIO,
        consent: true,
      }),
    ).rejects.toThrow(/CONTENT_REJECTED/);

    expect(spies.deduct).not.toHaveBeenCalled();
    expect(spies.submit).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});

describe('an avatar is charged for the length of its recording', () => {
  const request = { model: 'VEED_FABRIC' as const, seedImageUrl: IMAGE, audioUrl: AUDIO, consent: true };

  function setup(audioSeconds: number | null) {
    vi.stubEnv('VIDEO_PER_SECOND_PRICING', 'true');
    __setVeedGateDepsForTests({
      moderateImage: vi.fn(async () => ({ verdict: 'allowed' as const })),
      probe: vi.fn(async () => audioSeconds),
      log: vi.fn(),
      transcribe: vi.fn(async () => 'hello world'),
      moderateText: vi.fn(async () => ({ allowed: true })),
    });
    const reserve = vi.spyOn(creditsModule, 'reserveCredits').mockImplementation(async (_prisma, input) => input.amount);
    const rates: Record<string, number> = { 'generate:veed_fabric_480p': 225, 'generate:veed_fabric_720p': 420 };
    const prisma = {
      ...makePrisma(),
      featureCreditRate: {
        findUnique: vi.fn(async ({ where }: any) => (rates[where.featureKey] ? { creditsPerUnit: rates[where.featureKey], isActive: true } : null)),
        findMany: vi.fn(async () => Object.entries(rates).map(([featureKey, creditsPerUnit]) => ({ featureKey, creditsPerUnit }))),
      },
    };
    return { prisma, reserve, caller: appRouter.createCaller(makeCtx(prisma as never)) };
  }

  beforeEach(() => invalidatePrefix('feature:rate:'));
  afterEach(() => vi.unstubAllEnvs());

  it('the quote and the charge agree, whatever duration or resolution the client claims', async () => {
    const { prisma, reserve, caller } = setup(29.4);
    const quote = await caller.generation.avatarQuote({ audioUrl: AUDIO });
    expect(quote).toEqual({ seconds: 29.4, creditsByResolution: { '480p': 6615 } });

    await caller.generation.create({ ...request, duration: 5, resolution: '720p', acceptedCredits: 6615 });
    expect(reserve.mock.calls[0]![1]).toMatchObject({ featureKey: 'generate:veed_fabric_480p', amount: 6615 });
    expect((prisma.generationJob.create.mock.calls as any)[0][0].data).toMatchObject({ duration: 30, resolution: '480p' });
  });

  it('refuses to charge more than the price that was shown', async () => {
    const { reserve, caller } = setup(29.4);
    // An app that predates the quote sends no accepted price; it only ever showed 5 seconds.
    await expect(caller.generation.create(request)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
    await expect(caller.generation.create({ ...request, acceptedCredits: 1125 })).rejects.toThrow(/6,615 credits/);
    expect(reserve).not.toHaveBeenCalled();
    expect(spies.submit).not.toHaveBeenCalled();
  });

  it('a recording under 5 seconds still works from an older app, at its lower price', async () => {
    const { reserve, caller } = setup(4);
    await caller.generation.create(request);
    expect(reserve.mock.calls[0]![1]).toMatchObject({ amount: 900 });
  });

  it('refuses, uncharged, when the length cannot be read', async () => {
    const { reserve, caller } = setup(null);
    await expect(caller.generation.create({ ...request, acceptedCredits: 99_999 })).rejects.toThrow(/could not read the length/);
    await expect(caller.generation.avatarQuote({ audioUrl: AUDIO })).rejects.toThrow(/could not read the length/);
    expect(reserve).not.toHaveBeenCalled();
    expect(spies.submit).not.toHaveBeenCalled();
  });

  it('a retry is charged for the recording too, not the old flat price', async () => {
    const { prisma, caller } = setup(20);
    const failed = { ...prisma.job, status: 'FAILED', retryCount: 0, retryable: true, duration: 20, resolution: '480p', audioUrl: AUDIO, seedImageUrl: IMAGE, aspectRatio: '9:16', metadata: null };
    Object.assign(prisma.generationJob, {
      findFirst: vi.fn(async () => failed),
      findUnique: vi.fn(async () => failed),
      updateMany: vi.fn(async () => ({ count: 1 })),
    });
    vi.stubEnv('CREDIT_RESERVE_SETTLE', 'false');
    await caller.generation.retry({ jobId: 'job-1' });
    expect(spies.deduct.mock.calls[0]![2]).toBe('generate:veed_fabric_480p');
    expect(spies.deduct.mock.calls[0]![6]).toEqual({ amountCredits: 4500 });
  });
});
