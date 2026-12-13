'use client';

import Link from 'next/link';
import { useState } from 'react';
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
  const validLength = Number.isFinite(targetSeconds) && targetSeconds >= 120 && targetSeconds <= 600;
  const start = trpc.creative.production.startLongFilm.useMutation();
  const narrate = trpc.creative.production.narrateLongFilm.useMutation();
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
            onChange={(event) => setProjectId(event.target.value)}
            className="rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-4 py-3 font-semibold"
          >
            <option value="">Choose a project</option>
            {(projects.data ?? []).map((project: any) => (
              <option key={project.id} value={project.id}>{project.title}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          <span className="text-xs font-black uppercase text-[var(--noc-t4)]">Length (minutes, 2–10)</span>
          <input
            value={minutes}
            onChange={(event) => setMinutes(event.target.value)}
            inputMode="decimal"
            className="rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] px-4 py-3 font-semibold"
          />
        </label>
      </section>

      {!validLength && <p className="mt-3 rounded-xl bg-amber-500/10 p-3 text-sm font-bold text-amber-300">A long film runs from 2 to 10 minutes.</p>}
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
                  <p className="text-sm font-bold text-[var(--noc-t3)]">{chapter.sceneIds.length} scenes · {Math.round(chapter.runtimeSeconds)}s</p>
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

          <p className="text-sm font-semibold text-[var(--noc-t4)]">
            This is an estimate, not a run. Chaptered production is enabled for plans over eight scenes; starting a long film from here is the next step.
          </p>
        </section>
      )}

      <Link href="/create" className="mt-8 inline-block rounded-xl border border-[var(--noc-hairline)] px-4 py-3 font-black">Back to Create</Link>
    </main>
  );
}
