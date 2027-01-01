'use client';

import type { CSSProperties } from 'react';
import { trpc } from '@/lib/trpc';

/** Keeps an approved character picture, so the same face can be cast in other films and stories. */
export function SaveToCast({ assetId, className, style }: { assetId: string; className?: string; style?: CSSProperties }) {
  const utils = trpc.useUtils();
  const save = trpc.creative.cast.library.saveFromProject.useMutation({
    onSuccess: () => utils.creative.cast.library.list.invalidate(),
  });
  return (
    <>
      <button type="button" disabled={save.isPending || save.isSuccess} onClick={() => save.mutate({ assetId })} className={className} style={style}>
        {save.isSuccess ? 'Saved to My cast' : save.isPending ? 'Saving…' : 'Save to My cast'}
      </button>
      {save.error && <p role="alert" className="mt-1 text-xs text-[#e35d5d]">{save.error.message}</p>}
    </>
  );
}
