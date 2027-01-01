'use client';

import { useState } from 'react';
import type { inferRouterOutputs } from '@trpc/server';
import type { AppRouter } from '@raivstream/api';
import { trpc } from '@/lib/trpc';

export type FilmScriptView = NonNullable<inferRouterOutputs<AppRouter>['creative']['production']['longFilmScript']>;
type Scene = FilmScriptView['chapters'][number]['scenes'][number];

const quiet = 'rounded-lg border border-[var(--noc-hairline)] px-3 py-2 text-sm font-black disabled:opacity-40';
const field = 'w-full rounded-lg border border-[var(--noc-hairline)] bg-[var(--noc-page)] px-3 py-2 text-sm font-semibold';

function SceneCard({ projectId, script, scene, last, onSaved }: {
  projectId: string;
  script: FilmScriptView;
  scene: Scene;
  last: boolean;
  onSaved: (script: FilmScriptView) => void;
}) {
  const [draft, setDraft] = useState<{ title: string; happens: string; narration: string } | null>(null);
  const edit = trpc.creative.production.editLongFilmScene.useMutation({
    onSuccess: (saved) => {
      setDraft(null);
      onSaved(saved);
    },
  });
  const heading = `Scene ${scene.index + 1}`;

  if (draft) {
    return (
      <li className="grid gap-2 border-t border-[var(--noc-hairline)] py-3">
        <p className="text-sm font-black">{heading}</p>
        <label className="grid gap-1 text-xs font-bold text-[var(--noc-t3)]">Title
          <input className={field} maxLength={90} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
        </label>
        <label className="grid gap-1 text-xs font-bold text-[var(--noc-t3)]">What happens
          <textarea className={field} rows={4} maxLength={600} value={draft.happens} onChange={(event) => setDraft({ ...draft, happens: event.target.value })} />
        </label>
        <label className="grid gap-1 text-xs font-bold text-[var(--noc-t3)]">Narration (leave empty for none)
          <textarea className={field} rows={2} maxLength={260} value={draft.narration} onChange={(event) => setDraft({ ...draft, narration: event.target.value })} />
        </label>
        {edit.error && <p role="alert" className="text-sm font-bold text-red-400">{edit.error.message}</p>}
        <div className="flex gap-2">
          <button
            type="button"
            className="rounded-lg bg-[var(--noc-blue)] px-3 py-2 text-sm font-black text-white disabled:opacity-40"
            disabled={edit.isPending || !draft.title.trim() || !draft.happens.trim()}
            onClick={() => edit.mutate({ projectId, version: script.version, sceneIndex: scene.index, ...draft })}
          >
            {edit.isPending ? 'Saving…' : 'Save scene'}
          </button>
          <button type="button" className={quiet} disabled={edit.isPending} onClick={() => setDraft(null)}>Cancel</button>
        </div>
      </li>
    );
  }

  return (
    <li className="border-t border-[var(--noc-hairline)] py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-black">{scene.index + 1}. {scene.title}</p>
          <p className="text-xs font-bold text-[var(--noc-t4)]">{[scene.place, scene.time, scene.people.join(', ')].filter(Boolean).join(' · ')}</p>
        </div>
        {!script.started && (
          <button
            type="button"
            className={quiet}
            aria-label={`Edit ${heading}`}
            onClick={() => setDraft({ title: scene.title, happens: scene.happens, narration: scene.narration })}
          >
            Edit
          </button>
        )}
      </div>
      <p className="mt-2 text-sm font-semibold text-[var(--noc-t2)]">{scene.happens}</p>
      {scene.narration && <p className="mt-2 text-sm font-semibold italic text-[var(--noc-t3)]">“{scene.narration}”</p>}
      {!last && <p className="mt-2 text-xs font-bold text-[var(--noc-t4)]">Next: {scene.leadsTo}</p>}
    </li>
  );
}

/** The whole script, in order, for the creator to read and change before approving it. */
export function LongFilmScript({ projectId, script, onSaved }: {
  projectId: string;
  script: FilmScriptView;
  onSaved: (script: FilmScriptView) => void;
}) {
  return (
    <section className="grid gap-3" aria-label="Script">
      <h2 className="text-2xl font-black">{script.title}</h2>
      {script.chapters.map((chapter, index) => (
        <details key={`${script.targetSeconds}-${index}`} open={index === 0} className="rounded-xl bg-[var(--noc-card)] px-4 py-3">
          <summary className="cursor-pointer font-black">
            Chapter {index + 1}: {chapter.title}
            <span className="ml-2 text-xs font-bold text-[var(--noc-t4)]">{chapter.scenes.length} scenes · {Math.round(chapter.runtimeSeconds)}s</span>
          </summary>
          <p className="my-2 text-sm font-semibold text-[var(--noc-t3)]">{chapter.summary}</p>
          <ol>
            {chapter.scenes.map((scene) => (
              <SceneCard key={scene.index} projectId={projectId} script={script} scene={scene} last={scene.index === script.sceneCount - 1} onSaved={onSaved} />
            ))}
          </ol>
        </details>
      ))}
    </section>
  );
}
