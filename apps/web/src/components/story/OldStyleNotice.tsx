'use client';

import { savedStoryStyle, stylesForAudience } from '@/lib/storyVisualStyleOptions';
import { trpc } from '@/lib/trpc';

type Props = { project: { id: string; visualStyle?: string | null; audienceMode?: string | null }; isR16: boolean };

/** Shown on a story whose saved style can no longer be chosen. It names the old style and asks for a new one. */
export function OldStyleNotice({ project, isR16 }: Props) {
  const utils = trpc.useUtils();
  const save = trpc.story.updateProject.useMutation({ onSuccess: () => utils.story.getWorkspace.invalidate({ projectId: project.id }) });

  // A kids' story keeps the kids' styles on the main site too: the server accepts no others.
  const kids = isR16 || project.audienceMode === 'KIDS';
  const saved = savedStoryStyle(project.visualStyle, { kids, isR16 });
  if (!saved.oldLabel) return null;
  const name = isR16 ? 'r16Label' : 'label';

  return (
    <section
      aria-labelledby="old-style-title"
      className="rounded-2xl border border-[rgba(217,70,168,0.25)] bg-[rgba(217,70,168,0.08)] p-4"
    >
      <h2 id="old-style-title" className="text-base font-medium text-[var(--noc-t1)]">{isR16 ? 'Pick a new look for your story' : 'Choose a new style for this story'}</h2>
      <p className="mt-1 text-sm text-[var(--noc-t2)]">
        {isR16 ? 'Your story has an old look' : 'This story uses an old style'}, {saved.oldLabel}. Until you {isR16 ? 'pick' : 'choose'} a new one,
        new pictures use {saved.drawnAs[name]}. Pictures you already made stay the same.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {stylesForAudience(kids).map((option) => (
          <button
            key={option.value}
            type="button"
            disabled={save.isPending}
            onClick={() => save.mutate({ projectId: project.id, visualStyle: option.value })}
            className="min-h-11 rounded-xl border border-[rgba(233,233,237,0.16)] bg-[rgba(233,233,237,0.04)] px-4 text-sm font-medium text-[var(--noc-t1)] hover:border-[var(--noc-purple)] disabled:opacity-50"
          >
            {save.isPending && save.variables?.visualStyle === option.value ? 'Saving…' : option[name]}
          </button>
        ))}
      </div>
      {save.error && <p role="alert" className="mt-3 text-sm text-[#ff8f8f]">Your choice wasn&apos;t saved. Please try again.</p>}
    </section>
  );
}
