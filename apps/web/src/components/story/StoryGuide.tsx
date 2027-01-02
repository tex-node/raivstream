'use client';

import { useEffect, useState } from 'react';
import { trpc } from '@/lib/trpc';
import { useR16 } from '@/lib/r16';

/**
 * Homer as a story guide (HOMER-1): ideas, the next part, endings and cliffhangers. Homer suggests; nothing in the story
 * changes until the person uses a suggestion, and a used one can be undone.
 */

type Kind = 'IDEA' | 'FINISH' | 'ENDING' | 'CLIFFHANGER';
type StyleKey = 'suspense' | 'drama' | 'comedy' | 'heartfelt' | 'action';

const STYLES: Array<{ key: StyleKey; label: string }> = [
  { key: 'suspense', label: 'Suspense' },
  { key: 'drama', label: 'Drama' },
  { key: 'comedy', label: 'Physical comedy' },
  { key: 'heartfelt', label: 'Heartfelt comedy' },
  { key: 'action', label: 'Action' },
];
const MAX_STYLES = 4;

const ACTIONS: Record<Kind, { ask: string; busy: string; use: string }> = {
  IDEA: { ask: 'Give me ideas', busy: 'Thinking of ideas…', use: 'Use this idea' },
  FINISH: { ask: 'Finish my story', busy: 'Reading your story…', use: 'Add to my story' },
  ENDING: { ask: 'Better endings', busy: 'Writing endings…', use: 'Use this ending' },
  CLIFFHANGER: { ask: 'Cliffhangers', busy: 'Writing cliffhangers…', use: 'Use this cliffhanger' },
};

const field = 'w-full rounded-xl border border-[rgba(233,233,237,0.14)] bg-[rgba(233,233,237,0.05)] px-4 py-3 text-base text-[var(--noc-t1)] outline-none focus:border-[var(--noc-purple)]';
const quiet = 'min-h-11 rounded-xl border border-[rgba(233,233,237,0.16)] px-4 py-2 text-sm font-bold text-[var(--noc-t2)] disabled:opacity-50';
const chip = (on: boolean) =>
  `min-h-11 rounded-full border px-4 py-2 text-sm font-bold disabled:opacity-40 ${on ? 'border-[var(--noc-purple)] bg-[rgba(178,90,217,0.18)] text-[var(--noc-t1)]' : 'border-[rgba(233,233,237,0.16)] text-[var(--noc-t3)]'}`;

interface Props {
  kinds: Kind[];
  projectId?: string;
  seriesId?: string;
  /** What is in the idea box. */
  idea?: string;
  onIdea?: (text: string) => void;
  /** Called after the story changes. */
  onChanged?: () => void;
  /** A line shown above the guide. */
  note?: string;
  className?: string;
}

/** Shows nothing until the server says the guide is switched on, and nothing if it cannot say. */
export function StoryGuide({ note, className, ...props }: Props) {
  const enabled = trpc.storyGuide.enabled.useQuery(undefined, { retry: false, staleTime: 5 * 60_000 });
  if (enabled.data !== true) return null;
  return (
    <div className={className}>
      {note && <p className="mb-2 text-sm text-[var(--noc-t4)]">{note}</p>}
      <Guide {...props} />
    </div>
  );
}

function Guide({ kinds, projectId, seriesId, idea, onIdea, onChanged }: Props) {
  const isR16 = useR16();
  const utils = trpc.useUtils();
  const target = { projectId, seriesId };
  const hasStory = Boolean(projectId || seriesId);
  const state = trpc.storyGuide.state.useQuery(target, { enabled: hasStory, retry: false });
  const leaning = trpc.storyGuide.leaning.useQuery(undefined, { retry: false });

  const [styles, setStyles] = useState<'homer' | 'none' | StyleKey[]>('homer');
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [storyline, setStoryline] = useState('');
  const [notice, setNotice] = useState('');

  const suggest = trpc.storyGuide.suggest.useMutation({
    onMutate: () => { setNotice(''); setEditing(null); },
    onSuccess: () => { if (hasStory) void utils.storyGuide.state.invalidate(target); },
  });
  const [hidden, setHidden] = useState<string[]>([]);
  // A fresh answer is shown at once; after a reload the saved one comes from the server.
  const shown = suggest.data ?? state.data;
  const suggestions = (shown?.suggestions ?? []).filter((one) => !hidden.includes(one.id));

  const decided = () => {
    setEditing(null);
    void utils.storyGuide.leaning.invalidate();
    if (hasStory) void utils.storyGuide.state.invalidate(target);
  };
  const storyChanged = (text: string) => {
    suggest.reset();
    setNotice(text);
    decided();
    onChanged?.();
  };
  const accept = trpc.storyGuide.accept.useMutation({
    onSuccess: (result) => {
      if (onIdea && !hasStory) onIdea(result.text);
      storyChanged(hasStory ? 'Done. Your story has changed, and you can undo it.' : 'The idea is in the box. Change it as you like.');
    },
  });
  const reject = trpc.storyGuide.reject.useMutation({ onSuccess: (_result, input) => { setHidden((ids) => [...ids, input.id]); decided(); } });
  const undo = trpc.storyGuide.undo.useMutation({ onSuccess: () => storyChanged('Undone. Your story is back as it was.') });
  const reset = trpc.storyGuide.resetLeaning.useMutation({ onSuccess: () => void utils.storyGuide.leaning.invalidate() });
  const addStoryline = trpc.storyGuide.addStoryline.useMutation({ onSuccess: () => { setStoryline(''); decided(); onChanged?.(); } });

  const busy = suggest.isPending || accept.isPending || reject.isPending || undo.isPending;
  const error = suggest.error ?? accept.error ?? reject.error ?? undo.error;
  useEffect(() => { setHidden([]); }, [suggest.data]);

  const toggle = (key: StyleKey) => setStyles((current) => {
    const list = Array.isArray(current) ? current : [];
    const next = list.includes(key) ? list.filter((one) => one !== key) : [...list, key];
    return next.length ? next : 'homer';
  });
  const full = Array.isArray(styles) && styles.length >= MAX_STYLES;
  const storylines = state.data?.storylines ?? [];
  const needsStoryline = Boolean(seriesId) && state.isSuccess && storylines.length === 0;
  const use = (id: string, text?: string) => accept.mutate({ id, text });

  return (
    <section aria-label="Homer, your story guide" className="rounded-2xl border border-[rgba(178,90,217,0.35)] bg-[rgba(178,90,217,0.06)] p-4 sm:p-5">
      <h2 className="text-lg font-black text-[var(--noc-t1)]">{isR16 ? 'Ask Homer' : 'Homer, your story guide'}</h2>
      <p className="mt-1 text-sm text-[var(--noc-t3)]">
        {hasStory ? 'Homer suggests, you choose. Nothing changes until you use one.' : 'Stuck? Homer can suggest three ideas, from your words or from nothing.'}
      </p>

      <div role="group" aria-label="Style" className="mt-4 flex flex-wrap gap-2">
        <button type="button" aria-pressed={styles === 'homer'} onClick={() => setStyles('homer')} className={chip(styles === 'homer')}>Homer picks</button>
        {STYLES.map(({ key, label }) => {
          const on = Array.isArray(styles) && styles.includes(key);
          return <button key={key} type="button" aria-pressed={on} disabled={full && !on} onClick={() => toggle(key)} className={chip(on)}>{label}</button>;
        })}
        <button type="button" aria-pressed={styles === 'none'} onClick={() => setStyles('none')} className={chip(styles === 'none')}>No style</button>
      </div>
      <p className="mt-2 text-sm text-[var(--noc-t4)]">
        {styles === 'none' ? 'Suggestions without a particular style.'
          : styles === 'homer' ? 'Each suggestion is in a different style.'
            : styles.length === 1 ? 'Three takes on this style.'
              : styles.length < MAX_STYLES ? 'One in each style, and one that mixes them.' : 'One in each style.'}
      </p>

      {leaning.data?.favourite && (
        <p className="mt-2 flex flex-wrap items-center gap-x-2 text-sm text-[var(--noc-t3)]">
          <span><strong className="text-[var(--noc-t1)]">Leaning towards {leaning.data.favourite.label}.</strong> {leaning.data.because}</span>
          <button type="button" disabled={reset.isPending} onClick={() => reset.mutate()} className="min-h-11 font-bold text-[var(--noc-purple)] underline">Reset</button>
        </p>
      )}

      {seriesId && (
        <form className="mt-4" onSubmit={(event) => { event.preventDefault(); addStoryline.mutate({ seriesId, storyline }); }}>
          <label htmlFor="guide-storyline" className="text-sm font-bold text-[var(--noc-t2)]">
            {needsStoryline ? 'What question is still open in this series? A cliffhanger needs one.' : 'Add another open storyline (optional)'}
          </label>
          <div className="mt-2 flex flex-wrap gap-2">
            <input id="guide-storyline" value={storyline} maxLength={300} onChange={(event) => setStoryline(event.target.value)} placeholder="Who sent the letter?" className={`${field} min-w-0 flex-1 basis-56`} />
            <button type="submit" disabled={storyline.trim().length < 5 || addStoryline.isPending} className={quiet}>{addStoryline.isPending ? 'Adding…' : 'Add'}</button>
          </div>
          {addStoryline.error && <p role="alert" className="mt-2 text-sm font-bold text-red-400">{addStoryline.error.message}</p>}
        </form>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {kinds.map((kind) => (
          <button
            key={kind}
            type="button"
            disabled={busy || needsStoryline}
            onClick={() => suggest.mutate({ ...target, kind, styles, idea: kind === 'IDEA' ? idea?.trim().slice(0, 240) || undefined : undefined })}
            className="min-h-11 rounded-xl bg-[var(--noc-purple)] px-4 py-2 text-sm font-black text-[#0B0D12] disabled:opacity-50"
          >
            {suggest.isPending && suggest.variables?.kind === kind ? ACTIONS[kind].busy : ACTIONS[kind].ask}
          </button>
        ))}
        {state.data?.used && (
          <button type="button" disabled={busy} onClick={() => undo.mutate({ id: state.data!.used!.id })} className={quiet}>
            {undo.isPending ? 'Undoing…' : `Undo “${state.data.used.title}”`}
          </button>
        )}
      </div>

      <div aria-live="polite">
        {notice && !error && <p className="mt-3 text-sm font-bold text-[var(--noc-t1)]">{notice}</p>}
        {error && <p role="alert" className="mt-3 text-sm font-bold text-red-400">{error.message}</p>}
      </div>

      {!suggest.isPending && suggestions.length > 0 && (
        <div className="mt-4">
          {(shown?.missing.length ?? 0) > 0 && (
            <div className="mb-4">
              <h3 className="text-sm font-black text-[var(--noc-t1)]">What your story still needs</h3>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-[var(--noc-t2)]">{shown!.missing.map((entry) => <li key={entry}>{entry}</li>)}</ul>
            </div>
          )}
          <ul className="space-y-3">
            {suggestions.map((one) => (
              <li key={one.id} className="rounded-xl border border-[rgba(233,233,237,0.12)] bg-[var(--noc-page)] p-4">
                <p className="text-sm font-bold text-[var(--noc-purple)]">{one.styles.join(' + ') || 'No style'}</p>
                <h3 className="text-base font-black text-[var(--noc-t1)]">{one.title}</h3>
                {editing?.id === one.id ? (
                  <textarea aria-label={`Change “${one.title}”`} value={editing.text} maxLength={one.kind === 'IDEA' ? 240 : 4000} rows={one.kind === 'IDEA' ? 3 : 8} onChange={(event) => setEditing({ id: one.id, text: event.target.value })} className={`${field} mt-2`} />
                ) : (
                  <p className="mt-2 whitespace-pre-wrap text-base leading-relaxed text-[var(--noc-t2)]">{one.text}</p>
                )}
                <p className="mt-2 text-sm text-[var(--noc-t3)]"><strong>Why it works:</strong> {one.why}</p>
                {one.storyline && <p className="mt-1 text-sm text-[var(--noc-t3)]"><strong>Storyline:</strong> {one.storyline}</p>}
                {one.nextAnswer && <p className="mt-1 text-sm text-[var(--noc-t3)]"><strong>Next time must answer:</strong> {one.nextAnswer}</p>}
                {one.replaces && (
                  <details className="mt-2 text-sm text-[var(--noc-t3)]">
                    <summary className="min-h-8 cursor-pointer font-bold">Takes the place of your current ending</summary>
                    <p className="mt-1 whitespace-pre-wrap border-l-2 border-[rgba(233,233,237,0.2)] pl-3">{one.replaces}</p>
                  </details>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" disabled={busy || (editing?.id === one.id && !editing.text.trim())} onClick={() => use(one.id, editing?.id === one.id ? editing.text : undefined)} className="min-h-11 rounded-xl bg-[var(--noc-t1)] px-4 py-2 text-sm font-black text-[#0B0D12] disabled:opacity-50">
                    {accept.isPending && accept.variables?.id === one.id ? 'One moment…' : ACTIONS[one.kind].use}
                  </button>
                  {editing?.id === one.id
                    ? <button type="button" disabled={busy} onClick={() => setEditing(null)} className={quiet}>Cancel changes</button>
                    : <button type="button" disabled={busy} onClick={() => setEditing({ id: one.id, text: one.text })} className={quiet}>Change it</button>}
                  <button type="button" disabled={busy} onClick={() => reject.mutate({ id: one.id })} className={quiet}>Not for me</button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
