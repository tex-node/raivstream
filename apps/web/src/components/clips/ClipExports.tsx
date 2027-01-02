'use client';

import { trpc } from '@/lib/trpc';
import { downloadFile } from '@/lib/downloadFile';
import { formatSeconds } from '@/lib/clipEditor';

/** The videos made from one edit, newest first. */
export function ClipExports({ editId, title }: { editId: string; title: string }) {
  const exports = trpc.clipEdit.exports.useQuery({ id: editId }, {
    // Links last ten minutes, so an open page gets new ones before that.
    refetchInterval: (query) => (query.state.data?.some((row) => row.status === 'PENDING' || row.status === 'GENERATING') ? 4_000 : 8 * 60_000),
  });
  if (!exports.data?.length) return null;

  return (
    <section className="mt-8">
      <h2 className="mb-3 text-lg font-bold text-[var(--noc-t1)]">Finished videos</h2>
      <ul className="space-y-4">
        {exports.data.map((row) => (
          <li key={row.id} className="rounded-2xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] p-4">
            {row.status === 'READY' && row.url && (
              <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
                <video src={row.url} controls playsInline preload="metadata" aria-label="Finished video" className="max-h-96 max-w-full rounded-xl bg-black" />
                <div>
                  <p className="mb-2 text-sm text-[var(--noc-t4)]">{formatSeconds(row.durationSeconds ?? 0)}. Only you can see this until you share it.</p>
                  {row.label && <p className="mb-2 text-sm text-[var(--noc-t2)]">Put this in your description too: “{row.label}.”</p>}
                  <button type="button" className="noc-btn-outline px-5" onClick={() => void downloadFile(row.url!, `${title.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'video'}.mp4`)}>
                    Download
                  </button>
                </div>
              </div>
            )}
            {row.status === 'READY' && !row.url && <p className="text-sm text-[var(--noc-t4)]">This video cannot be opened right now. Refresh the page to try again.</p>}
            {(row.status === 'PENDING' || row.status === 'GENERATING') && (
              <p role="status" className="text-sm text-[var(--noc-t2)]">
                {row.status === 'PENDING' ? 'Waiting to start. Videos are made one at a time.' : 'Making your video. This can take a few minutes.'} You can leave this page.
              </p>
            )}
            {row.status === 'FAILED' && <p role="alert" className="text-sm font-semibold text-[var(--noc-pink-tint)]">{row.errorMessage}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
