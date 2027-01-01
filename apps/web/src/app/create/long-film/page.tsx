'use client';

import Link from 'next/link';
import { useState } from 'react';
import { extraButton } from '@/lib/longFilmExtras';
import { trpc } from '@/lib/trpc';

/**
 * Long-film pre-flight (10.1, 2026-12-13).
 *
 * The memo's rule is that the money is shown before generation, in currency, not in credits only. The API already returns
 * both from the same function a charge would read; this page is where a creator sees it: pick a project, pick a length,
 * read the chapter count and the price, and only then decide.
 *
 * It does not start a render. Chaptered production is wired for plans over eight scenes, but a creator surface for
 * launching one is a separate decision (and a separate charging flow per chapter), so this page stops at the estimate.
 */
export default function LongFilmPage() {
  const projects = trpc.creative.project.list.useQuery(undefined);
  const [projectId, setProjectId] = useState('');
  const [minutes, setMinutes] = useState('3');

  const targetSeconds = Math.round(Number(minutes) * 60);
  const validLength = Number.isFinite(targetSeconds) && targetSeconds >= 120 && targetSeconds <= 1800;
  const utils = trpc.useUtils();
  // Starting the film fixes the scenes, and a finished or refused purchase changes the price, so each re-reads it.
  const refreshExtras = () => utils.creative.production.longFilmExtras.invalidate();
  const start = trpc.creative.production.startLongFilm.useMutation({ onSettled: refreshExtras });
  const narrate = trpc.creative.production.narrateLongFilm.useMutation({ onSettled: refreshExtras });
  const score = trpc.creative.production.scoreLongFilm.useMutation({ onSettled: refreshExtras });
  const extras = trpc.creative.production.longFilmExtras.useQuery({ projectId }, { enabled: Boolean(projectId) });
  const narration = extraButton('narration', extras.data?.planned ? extras.data.narration : undefined);
  const music = extraButton('music', extras.data?.planned ? extras.data.music : undefined);
  const [confirming, setConfirming] = useState(false);
  const plan = trpc.creative.production.longFilmPlan.useQuery(
    { projectId, targetSeconds },
    { enabled: Boolean(projectId) && validLength },
  );

  return (
    <main className="mx-auto max-w-4xl px-4 py-10 text-[var(--noc-t1)]">
      <p className="text-sm font-black uppercase text-[var(--noc-blue)]">Raivstream 5.0</p>
      <h1 className="mt-2 text-3xl font-black">Long film plan</h1>
      <p className="mt-2 max-w-2xl font-semibold text-[var(--noc-t3)]">
        A film is planned in chapters so each render is a checkpoint, and the price is shown in naira before anything is generated.
      </p>

      <section className="mt-6 grid gap-4 sm:grid-cols-[2fr_1fr]">
        <label className="grid gap-1">
          <span className="text-xs font-black uppercase text-[var(--noc-t4)]">Project</span>
          <select
            value={projectId}
            onChange={(event) => {
              setProjectId(event.target.value);
              narrate.reset();
              score.reset();
            }}
            className="rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-4 py-3 font-semibold"
          >
            <option value="">Choose a project</option>
            {(projects.data ?? []).map((project: any) => (
              <option key={project.id} value={project.id}>{project.title}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          <span className="text-xs font-black uppercase text-[var(--noc-t4)]">Length (minutes, 2–30)</span>
          <input
            value={minutes}
            onChange={(event) => setMinutes(event.target.value)}
            inputMode="decimal"
            className="rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-4 py-3 font-semibold"
          />
        </label>
      </section>

      {!validLength && <p className="mt-3 rounded-xl bg-amber-500/10 p-3 text-sm font-bold text-amber-300">A long film runs from 2 to 30 minutes.</p>}
      {plan.isLoading && <p className="mt-6 font-semibold text-[var(--noc-t3)]">Planning…</p>}
      {plan.error && <p className="mt-6 rounded-xl bg-red-500/10 p-3 text-sm font-bold text-red-400">{plan.error.message}</p>}

      {plan.data && (
        <section className="mt-6 grid gap-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-2xl bg-[var(--noc-card)] p-4">
              <p className="text-xs font-black uppercase text-[var(--noc-t4)]">Running time</p>
              <p className="text-3xl font-black">{Math.round(plan.data.totalRuntimeSeconds / 60)}m {Math.round(plan.data.totalRuntimeSeconds % 60)}s</p>
            </div>
            <div className="rounded-2xl bg-[var(--noc-card)] p-4">
              <p className="text-xs font-black uppercase text-[var(--noc-t4)]">Scenes / chapters</p>
              <p className="text-3xl font-black">{plan.data.sceneCount} / {plan.data.chapters.length}</p>
            </div>
            <div className="rounded-2xl bg-[var(--noc-card)] p-4">
              <p className="text-xs font-black uppercase text-[var(--noc-t4)]">Price</p>
              <p className="text-3xl font-black">₦{plan.data.estimatedNaira.toLocaleString()}</p>
              <p className="text-xs font-bold text-[var(--noc-t4)]">{plan.data.estimatedCredits.toLocaleString()} credits · capped at {plan.data.creditCeiling.toLocaleString()}</p>
            </div>
          </div>

          <ol className="grid gap-2">
            {plan.data.chapters.map((chapter: any) => (
              <li key={chapter.index} className="rounded-xl bg-[var(--noc-card)] px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-black">Chapter {chapter.index + 1}</p>
                  <p className="text-sm font-bold text-[var(--noc-t3)]">
                    {chapter.sceneIds.length} scenes · {Math.round(chapter.runtimeSeconds)}s · ₦{Math.round((plan.data.estimatedNaira / plan.data.sceneCount) * chapter.sceneIds.length).toLocaleString()}
                  </p>
                </div>
                <p className="mt-1 text-xs font-bold text-[var(--noc-t4)]">{chapter.sceneIds.join(' · ')}</p>
              </li>
            ))}
          </ol>

          <div className="rounded-xl bg-[var(--noc-card)] p-4">
            <p className="text-sm font-black uppercase text-[var(--noc-purple)]">Notes</p>
            <ul className="mt-2 grid gap-1 text-sm font-semibold text-[var(--noc-t3)]">
              {plan.data.notes.map((note: string) => <li key={note}>{note}</li>)}
            </ul>
          </div>

          <div className="grid gap-3 rounded-xl bg-[var(--noc-card)] p-4">
            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={() => setConfirming(true)}
                disabled={!projectId || start.isPending || Boolean(start.data)}
                className="rounded-xl bg-[var(--noc-blue)] px-5 py-3 font-black text-white disabled:opacity-40"
              >
                {start.isPending ? 'Starting…' : start.data ? 'Production started' : 'Start production'}
              </button>
              <button
                onClick={() => narration.credits !== null && narrate.mutate({ projectId, maxCredits: narration.credits })}
                disabled={narration.credits === null || extras.isFetching || narrate.isPending}
                className="rounded-xl border border-[var(--noc-hairline)] px-4 py-3 text-sm font-black disabled:opacity-40"
              >
                {narrate.isPending ? 'Voicing the narration…' : narration.label}
              </button>
              {narrate.data && (
                <p className="text-sm font-bold text-[var(--noc-t3)]">
                  Narrated {narrate.data.narrated} scene{narrate.data.narrated === 1 ? '' : 's'} · {Math.min(narrate.data.chargedCredits, narrate.variables?.maxCredits ?? 0).toLocaleString()} credits
                </p>
              )}
              <button
                onClick={() => music.credits !== null && score.mutate({ projectId, maxCredits: music.credits })}
                disabled={music.credits === null || extras.isFetching || score.isPending}
                className="rounded-xl border border-[var(--noc-hairline)] px-4 py-3 text-sm font-black disabled:opacity-40"
              >
                {score.isPending ? 'Scoring the film…' : music.label}
              </button>
              {score.data && (
                <p className="text-sm font-bold text-[var(--noc-t3)]">
                  {score.data.skipped ? 'Score already in place' : `Score added · ${Math.min(score.data.chargedCredits, score.variables?.maxCredits ?? 0).toLocaleString()} credits`}
                </p>
              )}
              {score.error && <p className="text-sm font-bold text-red-400">{score.error.message}</p>}
            </div>

            {extras.data && !extras.data.planned && (
              <p className="text-sm font-bold text-[var(--noc-t3)]">Start production to see the prices for narration and music.</p>
            )}
            {extras.error && <p className="text-sm font-bold text-red-400">{extras.error.message}</p>}

            {confirming && !start.data && (
              <div className="rounded-xl bg-amber-500/10 p-3">
                <p className="text-sm font-bold text-amber-300">
                  Start a {Math.round(targetSeconds / 60)}-minute film for about ₦{plan.data.estimatedNaira.toLocaleString()}? Scenes are charged as they generate, and the run is capped at {plan.data.creditCeiling.toLocaleString()} credits.
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button onClick={() => start.mutate({ projectId, targetSeconds })} disabled={start.isPending} className="rounded-lg bg-amber-400 px-3 py-1 text-xs font-black text-[#172033] disabled:opacity-50">Start production</button>
                  <button onClick={() => setConfirming(false)} className="rounded-lg border border-[var(--noc-hairline)] px-3 py-1 text-xs font-black text-[var(--noc-t2)]">Cancel</button>
                </div>
              </div>
            )}

            {start.data && (
              <p className="text-sm font-bold text-emerald-300">
                {start.data.started ? 'Queued' : 'Already running'} · {start.data.sceneCount} scenes in {start.data.chapters.length} chapters · ₦{start.data.estimatedNaira.toLocaleString()} · ceiling {start.data.creditCeiling.toLocaleString()} credits. Watch it on the project page.
              </p>
            )}
            {start.error && <p className="text-sm font-bold text-red-400">{start.error.message}</p>}
            {narrate.error && <p className="text-sm font-bold text-red-400">{narrate.error.message}</p>}
          </div>

        </section>
      )}

      <Link href="/create" className="mt-8 inline-block rounded-xl border border-[var(--noc-hairline)] px-4 py-3 font-black">Back to Create</Link>
    </main>
  );
}
