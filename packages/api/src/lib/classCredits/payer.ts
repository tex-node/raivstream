/**
 * Who pays for a charge: the class pool or the person's own credits (ACAD-1).
 *
 * Roughly thirty places in the app charge credits, and all of them go through `lib/credits.ts`. The choice is made there,
 * from the request this module remembers, rather than at each place: one forgotten place would quietly spend a student's
 * own money. The rules, in order:
 *
 *   1. "Use my own credits" was pressed for this very action  -> own credits.
 *   2. The work already belongs to a class                     -> that class's pool.
 *   3. The student is working in class mode                    -> that class's pool, and the work now belongs to it.
 *   4. Otherwise                                               -> own credits, as before.
 *
 * When the pool cannot pay, the charge is refused. Nothing here falls back from 2 or 3 to own credits.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { PrismaClient } from '@raivstream/database';
import { assertCanSpend, ClassCreditRefusal, hasClassCredits, tagClassWork } from './pool';

interface PayerStore {
  userId: string;
  /** The class the person is working in, from the request. Checked against their membership before anything is spent. */
  classId: string | null;
  /** The person chose their own credits for this one action. */
  own: boolean;
  isR16: boolean;
  /** The story, film or job this request is about, looked up only if something is charged. */
  workId: () => Promise<string | null>;
  /** Kept so a page's generic "that failed" message cannot replace the real reason. */
  refusal: ClassCreditRefusal | null;
}

const storage = new AsyncLocalStorage<PayerStore>();

const once = <T>(load: () => Promise<T>) => {
  let value: Promise<T> | undefined;
  return () => (value ??= load());
};

/** Which piece of work a request is about, from the ids it carries. */
export async function workIdFromInput(prisma: PrismaClient, raw: unknown): Promise<string | null> {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const id = (name: string) => (typeof input[name] === 'string' && input[name] ? (input[name] as string) : null);
  const direct = id('projectId') ?? id('jobId');
  if (direct) return direct;
  const characterId = id('characterId');
  if (characterId) {
    return (await prisma.storyCharacterMemory.findUnique({ where: { id: characterId }, select: { projectId: true } }))?.projectId ?? null;
  }
  const sceneId = id('sceneId');
  if (sceneId) {
    return (await prisma.storySceneSeed.findUnique({ where: { id: sceneId }, select: { projectId: true } }))?.projectId ?? null;
  }
  const assetId = id('assetId');
  if (assetId) {
    const select = { projectId: true };
    return (
      (await prisma.storySceneAsset.findUnique({ where: { id: assetId }, select }))?.projectId ??
      (await prisma.creativeProducedAsset.findUnique({ where: { id: assetId }, select }))?.projectId ??
      null
    );
  }
  return null;
}

/** Runs one request with its payment choice remembered, and reports a refusal even if the page's own code hid it. */
export async function withRequestPayer<T extends { ok: boolean }>(
  request: {
    prisma: PrismaClient;
    userId: string;
    classId: string | null;
    own: boolean;
    isR16: boolean;
    rawInput: () => Promise<unknown>;
  },
  run: () => Promise<T>,
): Promise<T> {
  const store: PayerStore = {
    userId: request.userId,
    classId: request.classId,
    own: request.own,
    isR16: request.isR16,
    workId: once(async () => workIdFromInput(request.prisma, await request.rawInput())),
    refusal: null,
  };
  const result = await storage.run(store, run);
  if (!result.ok && store.refusal) throw store.refusal;
  return result;
}

/**
 * Runs a film's background work with the choice saved on its run. There is no request to ask by then, and the class
 * bar may have been closed since. A run started inside a request without a saved row keeps that request's choice.
 */
export async function withRunPayer<T>(
  prisma: PrismaClient,
  input: { projectId: string; runId?: string },
  run: () => Promise<T>,
): Promise<T> {
  if (!hasClassCredits(prisma)) return run();
  const current = storage.getStore();
  const project = await prisma.creativeProject.findUnique({ where: { id: input.projectId }, select: { userId: true } });
  if (!project) return run();
  const saved = input.runId
    ? await prisma.creativeProductionRun.findUnique({ where: { id: input.runId }, select: { payWith: true } })
    : null;
  const inherited = !saved && current?.userId === project.userId ? current : null;
  const store: PayerStore = {
    userId: project.userId,
    classId: inherited?.classId ?? null,
    own: saved ? saved.payWith === 'OWN' : inherited?.own ?? false,
    isR16: inherited?.isR16 ?? false,
    workId: async () => input.projectId,
    refusal: null,
  };
  try {
    return await storage.run(store, run);
  } finally {
    if (inherited && store.refusal) inherited.refusal = store.refusal;
  }
}

export interface ClassPayer {
  classId: string;
  workId: string;
}

/** Null = the person's own credits. Otherwise the pool to charge, which has still to agree. */
export async function resolveClassPayer(
  prisma: PrismaClient,
  userId: string,
  referenceId: string,
  knownWorkId?: string,
): Promise<ClassPayer | null> {
  const store = storage.getStore();
  if (!store || store.userId !== userId || store.own || !hasClassCredits(prisma)) return null;
  const workId = knownWorkId ?? (await store.workId());
  const tag = workId ? await prisma.academyClassWork.findUnique({ where: { workId } }) : null;
  const classId = tag && tag.studentId === userId ? tag.classId : store.classId;
  if (!classId) return null;
  const kidsStory = workId
    ? (await prisma.storyProject.findUnique({ where: { id: workId }, select: { audienceMode: true } }))?.audienceMode === 'KIDS'
    : false;
  if (store.isR16 || kidsStory) throw noteRefusal(new ClassCreditRefusal('KIDS', classId));
  return { classId, workId: workId ?? referenceId };
}

/** Remembers a refusal for `withRequestPayer`, and hands it back to be thrown. */
export function noteRefusal<T>(error: T): T {
  const store = storage.getStore();
  if (store && error instanceof ClassCreditRefusal) store.refusal = error;
  return error;
}

/**
 * Decides who pays for a film before it is queued. The worker charges later with nobody there to answer, so a pool that
 * cannot cover even the next picture or clip is refused now, while the student can still choose what to do.
 */
export async function prepareRunPayment(
  prisma: PrismaClient,
  input: { userId: string; projectId: string; atLeast: number },
): Promise<{ payWith: 'CLASS' | 'OWN' } | null> {
  if (!hasClassCredits(prisma)) return null;
  const payer = await resolveClassPayer(prisma, input.userId, input.projectId, input.projectId);
  if (!payer) return { payWith: 'OWN' };
  try {
    await assertCanSpend(prisma, payer.classId, input.userId, input.atLeast);
  } catch (error) {
    throw noteRefusal(error);
  }
  await tagClassWork(prisma, { workId: input.projectId, classId: payer.classId, studentId: input.userId });
  return { payWith: 'CLASS' };
}
