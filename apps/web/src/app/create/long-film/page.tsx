'use client';

import Link from 'next/link';
import { useState } from 'react';
import { LongFilmScript, type FilmScriptView } from '@/components/creative/LongFilmScript';
import { trpc } from '@/lib/trpc';

/**
 * Plan a long film: pick a project and a length, read the whole script and its price, then approve and start.
 *
 * Writing, rewriting and editing the script are free. Only an approved script can be started, and a change after approval
 * needs approving again, so nobody pays for a film they have not read.
 */
export default function LongFilmPage() {
  const projects = trpc.creative.project.list.useQuery(undefined);
  const [projectId, setProjectId] = useState('');
  const [minutes, setMinutes] = useState('3');

  const targetSeconds = Math.round(Number(minutes) * 60);
  const validLength = Number.isFinite(targetSeconds) && targetSeconds >= 120 && targetSeconds <= 1800;
  const utils = trpc.useUtils();
  const start = trpc.creative.production.startLongFilm.useMutation({ onSettled: () => utils.creative.production.longFilmScript.invalidate() });
  const narrate = trpc.creative.production.narrateLongFilm.useMutation();
  const score = trpc.creative.production.scoreLongFilm.useMutation();
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState('');
  const script = trpc.creative.production.longFilmScript.useQuery({ projectId }, { enabled: Boolean(projectId) });
  const keep = (saved: FilmScriptView) => {
    utils.creative.production.longFilmScript.setData({ projectId }, saved);
    setConfirming(false);
  };
  // A refusal usually means the script or price moved on, and a lost connection may still have saved: read it again.
  const reread = () => utils.creative.production.longFilmScript.invalidate();
  const write = trpc.creative.production.writeLongFilmScript.useMutation({
    onSuccess: () => {
      setNote('');
      setConfirming(false);
      start.reset();
      approve.reset();
    },
    onSettled: reread,
  });
  const approve = trpc.creative.production.approveLongFilmScript.useMutation({ onSettled: reread });
  const film = script.data ?? null;
  const filmMinutes = film ? film.targetSeconds / 60 : 0;
  const plan = trpc.creative.production.longFilmPlan.useQuery(
    { projectId, targetSeconds },
    { enabled: Boolean(projectId) && validLength && script.isSuccess && !script.data },
  );

  // Both come from the same pricing: the script's own film once there is one, otherwise a film of the chosen length.
  const shape = film ?? plan.data;
  const unstarted = Boolean(film && !film.started);

  return (
    <main className="mx-auto max-w-4xl px-4 py-10 text-[var(--noc-t1)]">
      <p className="text-sm font-black uppercase text-[var(--noc-blue)]">Raivstream 5.0</p>
      <h1 className="mt-2 text-3xl font-black">Long film plan</h1>
      <p className="mt-2 max-w-2xl font-semibold text-[var(--noc-t3)]">
        Read the whole story scene by scene, change what you like, and see the price. You pay only after you approve the script and start the film.
      </p>

      <section className="mt-6 grid gap-4 sm:grid-cols-[2fr_1fr]">
        <label className="grid gap-1">
          <span className="text-xs font-black uppercase text-[var(--noc-t4)]">Project</span>
          <select
            value={projectId}
            onChange={(event) => {
              setProjectId(event.target.value);
              setConfirming(false);
              setNote('');
              write.reset();
              approve.reset();
              start.reset();
              narrate.reset();
              score.reset();
            }}
            disabled={write.isPending}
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
      {script.isLoading && <p className="mt-6 font-semibold text-[var(--noc-t3)]">Opening…</p>}
      {script.error && <p role="alert" className="mt-6 rounded-xl bg-red-500/10 p-3 text-sm font-bold text-red-400">{script.error.message}</p>}
      {plan.isLoading && <p className="mt-6 font-semibold text-[var(--noc-t3)]">Planning…</p>}
      {plan.error && <p className="mt-6 rounded-xl bg-red-500/10 p-3 text-sm font-bold text-red-400">{plan.error.message}</p>}

      {shape && (
        <section className="mt-6 grid gap-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-2xl bg-[var(--noc-card)] p-4">
              <p className="text-xs font-black uppercase text-[var(--noc-t4)]">Running time</p>
              <p className="text-3xl font-black">{Math.floor(shape.totalRuntimeSeconds / 60)}m {Math.round(shape.totalRuntimeSeconds % 60)}s</p>
            </div>
            <div className="rounded-2xl bg-[var(--noc-card)] p-4">
              <p className="text-xs font-black uppercase text-[var(--noc-t4)]">Scenes / chapters</p>
              <p className="text-3xl font-black">{shape.sceneCount} / {shape.chapters.length}</p>
            </div>
            <div className="rounded-2xl bg-[var(--noc-card)] p-4">
              <p className="text-xs font-black uppercase text-[var(--noc-t4)]">Price</p>
              <p className="text-3xl font-black">₦{shape.estimatedNaira.toLocaleString()}</p>
              <p className="text-xs font-bold text-[var(--noc-t4)]">{shape.estimatedCredits.toLocaleString()} credits · capped at {shape.creditCeiling.toLocaleString()}</p>
            </div>
          </div>

          <div className="grid gap-3 rounded-xl bg-[var(--noc-card)] p-4">
            {film && !film.started && Math.round(filmMinutes * 60) !== targetSeconds && validLength && (
              <p className="text-sm font-bold text-amber-300">This script is for a {filmMinutes}-minute film. Write a new one to get {minutes} minutes.</p>
            )}
            {film && (
              <label className="grid gap-1 text-xs font-bold text-[var(--noc-t3)]">What should change? (optional)
                <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={500} className="rounded-lg border border-[var(--noc-hairline)] bg-[var(--noc-page)] px-3 py-2 text-sm font-semibold" />
              </label>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={() => write.mutate({ projectId, targetSeconds, note: note.trim() || undefined })}
                disabled={!validLength || write.isPending || approve.isPending || start.isPending}
                className={film
                  ? 'rounded-xl border border-[var(--noc-hairline)] px-4 py-3 text-sm font-black disabled:opacity-40'
                  : 'rounded-xl bg-[var(--noc-blue)] px-5 py-3 font-black text-white disabled:opacity-40'}
              >
                {write.isPending ? 'Writing the script…' : film ? 'Write a new script' : 'Write the script'}
              </button>
              <p className="text-sm font-bold text-[var(--noc-t3)]">
                {write.isPending ? 'A long film can take a few minutes. Keep this page open.' : film?.started ? 'Free. Makes a different film, which can start when this one has finished.' : film ? 'Free. Replaces this script, including your edits.' : 'Free. You approve it before paying.'}
              </p>
            </div>
            {write.error && <p role="alert" className="text-sm font-bold text-red-400">{write.error.message}</p>}
          </div>

          {film && <LongFilmScript projectId={projectId} script={film} onSaved={keep} />}

          <div className="grid gap-3 rounded-xl bg-[var(--noc-card)] p-4">
            <div className="flex flex-wrap items-center gap-3">
              {film && !film.started && (
                <button
                  onClick={() => approve.mutate({ projectId, version: film.version, credits: film.estimatedCredits })}
                  disabled={film.approved || approve.isPending || write.isPending}
                  className="rounded-xl border border-[var(--noc-blue)] px-5 py-3 font-black disabled:opacity-60"
                >
                  {approve.isPending ? 'Approving…' : film.approved ? 'Script approved' : 'Approve script'}
                </button>
              )}
              <button
                onClick={() => setConfirming(true)}
                disabled={!film?.approved || film.started || start.isPending || write.isPending}
                className="rounded-xl bg-[var(--noc-blue)] px-5 py-3 font-black text-white disabled:opacity-40"
              >
                {start.isPending ? 'Starting…' : film?.started ? 'Production started' : 'Start production'}
              </button>
              <button
                onClick={() => narrate.mutate({ projectId })}
                disabled={!projectId || unstarted || narrate.isPending}
                className="rounded-xl border border-[var(--noc-hairline)] px-4 py-3 text-sm font-black disabled:opacity-40"
              >
                {narrate.isPending ? 'Voicing the narration…' : 'Add narration'}
              </button>
              {narrate.data && (
                <p className="text-sm font-bold text-[var(--noc-t3)]">
                  Narrated {narrate.data.narrated} scene{narrate.data.narrated === 1 ? '' : 's'} · {narrate.data.chargedCredits.toLocaleString()} credits
                </p>
              )}
              <button
                onClick={() => score.mutate({ projectId })}
                disabled={!projectId || unstarted || score.isPending}
                className="rounded-xl border border-[var(--noc-hairline)] px-4 py-3 text-sm font-black disabled:opacity-40"
              >
                {score.isPending ? 'Scoring the film…' : 'Add music'}
              </button>
              {score.data && (
                <p className="text-sm font-bold text-[var(--noc-t3)]">
                  {score.data.skipped ? 'Score already in place' : `Score added · ${score.data.chargedCredits.toLocaleString()} credits`}
                </p>
              )}
              {score.error && <p className="text-sm font-bold text-red-400">{score.error.message}</p>}
            </div>

            {!film && <p className="text-sm font-bold text-[var(--noc-t3)]">Write and approve the script to start production.</p>}
            {film && !film.approved && <p className="text-sm font-bold text-[var(--noc-t3)]">Read the script, then approve it to unlock production. Nothing has been charged.</p>}
            {approve.error && <p role="alert" className="text-sm font-bold text-red-400">{approve.error.message}</p>}

            {confirming && film?.approved && !film.started && (
              <div className="rounded-xl bg-amber-500/10 p-3">
                <p className="text-sm font-bold text-amber-300">
                  Start this {filmMinutes}-minute film for about ₦{shape.estimatedNaira.toLocaleString()}? Scenes are charged as they generate, and the run is capped at {shape.creditCeiling.toLocaleString()} credits.
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button onClick={() => start.mutate({ projectId, scriptVersion: film.version })} disabled={start.isPending} className="rounded-lg bg-amber-400 px-3 py-1 text-xs font-black text-[#172033] disabled:opacity-50">Start production</button>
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
