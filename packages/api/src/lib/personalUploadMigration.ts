/**
 * Moves photos and recordings uploaded before private storage existed out of the public bucket.
 * Used by scripts/move-personal-uploads.ts. Each step can be repeated safely.
 */

import { isPersonalUploadKey, privateRef } from './privateMedia';

export interface UploadStore {
  listPublic: () => Promise<Array<{ key: string; size: number }>>;
  /** Size of the private copy, or null if there is none. */
  privateSize: (key: string) => Promise<number | null>;
  copyToPrivate: (key: string) => Promise<void>;
  deletePublic: (key: string) => Promise<void>;
}

/** Replaces the public address of every moved file, wherever it sits inside a JSON value or string. */
export function rewritePersonalUrls<T>(value: T, publicBase: string, moved: ReadonlySet<string>): T {
  const base = `${publicBase.replace(/\/$/, '')}/`;
  const visit = (node: unknown): unknown => {
    if (typeof node === 'string') {
      const key = node.startsWith(base) ? node.slice(base.length).split(/[?#]/)[0]! : null;
      return key && moved.has(key) ? privateRef(key) : node;
    }
    if (Array.isArray(node)) return node.map(visit);
    if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, visit(v)]));
    return node;
  };
  return visit(value) as T;
}

/** Copies what is missing, then confirms each copy by size. A key is "moved" only once confirmed. */
export async function copyPersonalUploads(store: UploadStore, apply: boolean) {
  const personal = (await store.listPublic()).filter((object) => isPersonalUploadKey(object.key));
  const moved = new Set<string>();
  const failed: string[] = [];
  for (const { key, size } of personal) {
    try {
      let copied = (await store.privateSize(key)) === size;
      if (!copied && apply) {
        await store.copyToPrivate(key);
        copied = (await store.privateSize(key)) === size;
        if (!copied) failed.push(key);
      }
      if (copied) moved.add(key);
    } catch {
      failed.push(key);
    }
  }
  return { found: personal.length, moved, failed };
}
