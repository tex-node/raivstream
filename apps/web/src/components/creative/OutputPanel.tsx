'use client';

import { useState } from 'react';
import { SHORT_CUT_LENGTHS, shortCutProblem } from '@raivstream/api/src/lib/creative/output/shortCut';
import { trpc } from '@/lib/trpc';

type Output = {
  id: string;
  versionId: string;
  versionNumber: number;
  format: string;
  durationSeconds: number | null;
  status: string;
  assetUrl: string | null;
  errorMessage: string | null;
};

const FORMAT_OPTIONS = [
  { value: 'MASTER', label: '9:16 · Master' },
  { value: 'PORTRAIT', label: '9:16 · Vertical' },
  { value: 'LANDSCAPE', label: '16:9 · YouTube' },
  { value: 'SQUARE', label: '1:1 · Square social' },
] as const;

/** Why a short cut of this length is no use for this film, in a few words. */
function whyNot(seconds: number, sceneCount: number, filmSeconds: number) {
  if (filmSeconds <= seconds) return 'film is already this short';
  return shortCutProblem(sceneCount, seconds) ? 'too many scenes' : null;
}

/**
 * Raivstream 5.0 — Outputs: derivatives of the approved version. The creator
 * asks for a format/cut; the mechanics (crop, trim, re-encode) are ours.
 */
export function OutputPanel({ projectId, currentVersionId, sceneCount, filmSeconds }: {
  projectId: string;
  currentVersionId?: string | null;
  sceneCount: number;
  filmSeconds: number;
}) {
  const [format, setFormat] = useState<string>('LANDSCAPE');
  const [duration, setDuration] = useState<string>('');
  const outputs = trpc.creative.output.list.useQuery({ projectId }, {
    // Keeps checking while a video is being made, so leaving this page and coming back still shows it finish.
    refetchInterval: (query) => (query.state.data?.some((output) => output.status === 'GENERATING' && Date.now() - new Date(output.createdAt).getTime() < 15 * 60_000) ? 4_000 : false),
  });
  const derive = trpc.creative.output.derive.useMutation({
    onSuccess: (result) => {
      if (result?.output?.id) render.mutate({ projectId, outputId: result.output.id });
    },
  });
  const render = trpc.creative.output.render.useMutation({ onSuccess: () => outputs.refetch() });
  const list = (outputs.data ?? []) as Output[];

  const canDerive = Boolean(currentVersionId) && !derive.isPending && !render.isPending;

  return (
    <section id="outputs" className="space-y-4">
      <div className="rounded-2xl border border-dashed border-[rgba(79,139,214,0.4)] bg-[rgba(79,139,214,0.06)] p-5">
        <p className="text-[10px] font-black uppercase tracking-widest text-[var(--noc-blue)]">Outputs</p>
        <p className="mt-1 text-sm text-[var(--noc-t3)]">Make other versions of your approved film. Pick a shape and a length.</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <select aria-label="Shape" value={format} onChange={(e) => setFormat(e.target.value)} className="rounded-xl border border-[rgba(233,233,237,0.14)] bg-[rgba(233,233,237,0.05)] px-3 py-2 text-sm font-semibold text-[var(--noc-t1)]">
            {FORMAT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value} className="bg-[var(--noc-page)] text-[var(--noc-t1)]">{option.label}</option>
            ))}
          </select>
          <select aria-label="Length" value={duration} onChange={(e) => setDuration(e.target.value)} className="rounded-xl border border-[rgba(233,233,237,0.14)] bg-[rgba(233,233,237,0.05)] px-3 py-2 text-sm font-semibold text-[var(--noc-t1)]">
            <option value="" className="bg-[var(--noc-page)] text-[var(--noc-t1)]">Full length</option>
            {SHORT_CUT_LENGTHS.map((seconds) => {
              const reason = whyNot(seconds, sceneCount, filmSeconds);
              return (
                <option key={seconds} value={seconds} disabled={Boolean(reason)} className="bg-[var(--noc-page)] text-[var(--noc-t1)]">
                  {seconds}-second short cut{reason ? ` (${reason})` : ''}
                </option>
              );
            })}
          </select>
          <button
            type="button"
            disabled={!canDerive}
            onClick={() => currentVersionId && derive.mutate({ projectId, versionId: currentVersionId, format: format as 'MASTER' | 'LANDSCAPE' | 'PORTRAIT' | 'SQUARE', durationSeconds: duration ? Number(duration) : undefined })}
            className="rounded-xl bg-[linear-gradient(90deg,#4f8bd6,#b25ad9)] px-5 py-2 text-sm font-black text-[#0B0D12] disabled:opacity-40"
          >
            {derive.isPending || render.isPending ? 'Making…' : 'Make this version'}
          </button>
        </div>
        {duration && (
          <p className="mt-2 text-xs text-[var(--noc-t4)]">
            Keeps a moment from {sceneCount > 1 ? `all ${sceneCount} scenes` : 'your scene'} and your closing message. Spoken narration is left out, except the closing line.
          </p>
        )}
        {!currentVersionId && <p className="mt-2 text-xs text-[var(--noc-t5)]">Create and approve a version first.</p>}
        {(derive.error ?? render.error) && <p className="mt-2 text-sm text-[#e35d5d]">{(derive.error ?? render.error)?.message}</p>}
      </div>

      {list.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((output) => (
            <article key={output.id} className="rounded-2xl border border-[rgba(233,233,237,0.1)] bg-[rgba(233,233,237,0.03)] p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-black">{FORMAT_OPTIONS.find((f) => f.value === output.format)?.label ?? output.format}</p>
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-black uppercase"
                  style={{ background: output.status === 'READY' ? 'rgba(79,139,214,0.16)' : output.status === 'FAILED' ? 'rgba(227,93,93,0.16)' : 'rgba(217,70,168,0.16)', color: output.status === 'READY' ? 'var(--noc-blue)' : output.status === 'FAILED' ? '#e35d5d' : 'var(--noc-magenta)' }}
                >
                  {output.status === 'READY' ? 'Ready' : output.status === 'FAILED' ? 'Failed' : output.status}
                </span>
              </div>
              <p className="text-xs text-[var(--noc-t6)]">
                v{output.versionNumber}{output.durationSeconds ? ` · ${Math.round(output.durationSeconds)}s` : ' · full'}
              </p>
              {output.status === 'READY' && output.assetUrl ? (
                <video controls src={output.assetUrl} className="mt-2 w-full rounded-xl" />
              ) : (
                <div className="mt-2 flex aspect-video items-center justify-center rounded-xl bg-[rgba(233,233,237,0.04)] text-xs font-bold text-[var(--noc-t6)]">
                  {output.status === 'FAILED' ? output.errorMessage ?? 'Failed' : 'Making it. This can take a few minutes.'}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}