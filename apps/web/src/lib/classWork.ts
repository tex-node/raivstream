'use client';

/**
 * "I am doing class work" (ACAD-1): which class's credits pay, kept for this browser until the student stops it.
 *
 * It is kept across tabs on purpose. If a second tab forgot it, new class work there would spend the student's own credits.
 * This is only a request: the server checks the student, the class and the limit every time.
 */
import { useSyncExternalStore } from 'react';

export interface ClassWork { classId: string; title: string; userId: string }

const KEY = 'rv_class_work';
/** How long "use my own credits" waits for the student to press the button again. */
export const OWN_CHOICE_MS = 2 * 60_000;

const listeners = new Set<() => void>();
let cachedRaw: string | null = null;
let cached: ClassWork | null = null;

export function readClassWork(): ClassWork | null {
  if (typeof window === 'undefined') return null;
  let raw: string | null = null;
  try { raw = window.localStorage.getItem(KEY); } catch { /* storage blocked: no class mode */ }
  if (raw === cachedRaw) return cached;
  cachedRaw = raw;
  try {
    const value = raw ? (JSON.parse(raw) as Partial<ClassWork>) : null;
    cached = value?.classId && value.userId ? { classId: value.classId, userId: value.userId, title: value.title ?? 'Class' } : null;
  } catch {
    cached = null;
  }
  return cached;
}

const changed = () => listeners.forEach((listener) => listener());

export function startClassWork(work: ClassWork) {
  window.localStorage.setItem(KEY, JSON.stringify(work));
  changed();
}

export function stopClassWork() {
  try { window.localStorage.removeItem(KEY); } catch { /* nothing was kept */ }
  changed();
}

// ─── A refusal, and the student's answer to it ───────────────────────────────

export interface ClassRefusal { path: string; message: string; kids: boolean }

let refusal: ClassRefusal | null = null;
let ownChoice: { path: string; until: number } | null = null;

/** Keeps a class refusal from a failed request, so one dialog can explain it on any page. */
export function noteClassRefusal(error: unknown) {
  const shape = error as { message?: string; data?: { path?: string; classCredits?: { reason: string } } } | null;
  if (!shape?.data?.classCredits || !shape.data.path) return;
  refusal = { path: shape.data.path, message: shape.message ?? '', kids: shape.data.classCredits.reason === 'KIDS' };
  changed();
}

export function clearClassRefusal() {
  refusal = null;
  changed();
}

/** "Use my own credits for this": one sending of this one action, and only if it happens soon. */
export function allowOwnCreditsOnce(path: string, now = Date.now()) {
  ownChoice = { path, until: now + OWN_CHOICE_MS };
  refusal = null;
  changed();
}

export function cancelOwnCredits() {
  ownChoice = null;
  changed();
}

/** The headers for one batch of requests. Sending the own-credits choice uses it up. */
export function paymentHeaders(ops: ReadonlyArray<{ path: string; type: string }>, now = Date.now()): Record<string, string> {
  const headers: Record<string, string> = {};
  const work = readClassWork();
  if (work) headers['x-raiv-class'] = work.classId;
  if (ownChoice && ownChoice.until < now) cancelOwnCredits();
  if (ownChoice) {
    // One press of one button. Two of the same action sent together were not both agreed to, so neither is paid this way.
    const matching = ops.filter((op) => op.type === 'mutation' && op.path === ownChoice!.path);
    if (matching.length > 0) {
      if (matching.length === 1) headers['x-raiv-own-credits'] = ownChoice.path;
      cancelOwnCredits();
    }
  }
  return headers;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
};

export const useClassWork = () => useSyncExternalStore(subscribe, readClassWork, () => null);
export const useClassRefusal = () => useSyncExternalStore(subscribe, () => refusal, () => null);
export const useOwnChoice = () => useSyncExternalStore(subscribe, () => ownChoice, () => null);
