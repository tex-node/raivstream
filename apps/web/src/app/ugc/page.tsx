'use client';

/** UGC video, step by step: five short parts about something the person uses, with an honest label drawn on the video. */

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { GUIDE_MAX_SECONDS, GUIDE_PARTS, guideLabel, MAX_BRAND_LENGTH, type Guide, type GuidePart } from '@raivstream/api/src/lib/clipEdit/guide';
import { Navbar } from '@/components/layout/Navbar';
import { ClipExports } from '@/components/clips/ClipExports';
import { UgcPart } from '@/components/clips/UgcPart';
import { trpc } from '@/lib/trpc';
import { draftSeconds, errorText, formatSeconds, LINK_REFRESH_MS, readDuration, type DraftClip } from '@/lib/clipEditor';
import { draftClip, emptyUgc, fromGuide, saveProblem, stillToDo, toGuide, type UgcDraft } from '@/lib/ugc';

const PAID: Array<{ id: Guide['paid']; label: string }> = [
  { id: 'NO', label: 'No, I got it myself' },
  { id: 'GIFT', label: 'It was given to me free' },
  { id: 'PAID', label: 'I am being paid' },
];
const FIRST_SECONDS = 5;

const inputOf = (draft: UgcDraft) => ({ title: draft.title, shape: 'PORTRAIT' as const, guide: toGuide(draft) });

export default function UgcPage() {
  const utils = trpc.useUtils();
  const [editId, setEditId] = useState<string | null>(null);
  const [draft, setDraft] = useState<UgcDraft>(emptyUgc);
  const [savedAs, setSavedAs] = useState(() => JSON.stringify(inputOf(emptyUgc())));
  const [durations, setDurations] = useState<Record<string, number>>({});
  const [adding, setAdding] = useState<GuidePart | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mine = trpc.clipEdit.list.useQuery();
  // Looked up again on coming back from the upload page, which opens in its own tab.
  const library = trpc.clipEdit.clips.useQuery(undefined, { refetchInterval: LINK_REFRESH_MS, staleTime: 0, refetchOnWindowFocus: true });
  const current = trpc.clipEdit.get.useQuery({ id: editId ?? '' }, { enabled: editId !== null, refetchInterval: LINK_REFRESH_MS });
  const save = trpc.clipEdit.saveGuided.useMutation();
  const startExport = trpc.clipEdit.export.useMutation();
  const remove = trpc.clipEdit.delete.useMutation();

  const videos = useMemo(
    () => new Map([...(current.data?.videos ?? []), ...(library.data ?? [])].map((video) => [video.source, video])),
    [current.data, library.data],
  );
  const limits = mine.data?.limits;
  const edits = mine.data?.edits.filter((edit) => edit.guided) ?? [];
  const input = inputOf(draft);
  const unsaved = JSON.stringify(input) !== savedAs;
  const busy = save.isPending || startExport.isPending || remove.isPending || adding !== null;
  const clips = Object.values(draft.clips).filter((clip): clip is DraftClip => clip !== null);
  const isAi = (source: string) => videos.get(source)?.madeWithAi ?? false;
  const cannotSave = limits ? saveProblem(draft, durations, limits) : null;
  const todo = [...(cannotSave ? [cannotSave] : []), ...stillToDo(draft, isAi)];
  const label = guideLabel(draft, draft.aiInUploads || clips.some((clip) => isAi(clip.source)));
  const needsBrand = draft.paid === 'GIFT' || draft.paid === 'PAID';

  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  const update = (next: (before: UgcDraft) => UgcDraft) => { setNotice(null); setError(null); setDraft(next); };
  const change = (next: Partial<UgcDraft>) => update((before) => ({ ...before, ...next }));
  const setClip = (id: GuidePart, next: (clip: DraftClip | null) => DraftClip | null) =>
    update((before) => ({ ...before, clips: { ...before.clips, [id]: next(before.clips[id]) } }));
  const noteDuration = (source: string, seconds: number) =>
    setDurations((before) => (before[source] === seconds ? before : { ...before, [source]: seconds }));
  const attempt = async (work: () => Promise<void>) => {
    setError(null);
    setNotice(null);
    try { await work(); } catch (failure) { setError(errorText(failure as Error)); }
  };

  const show = (id: string | null, next: UgcDraft) => {
    setEditId(id);
    setDraft(next);
    setSavedAs(JSON.stringify(inputOf(next)));
    setError(null);
    setNotice(null);
  };
  const mayLeave = () => !unsaved || window.confirm('Leave this video without saving your changes?');
  const open = (id: string) => attempt(async () => {
    if (!mayLeave()) return;
    const edit = await utils.clipEdit.get.fetch({ id });
    if (edit.guide) show(id, fromGuide(edit.title, edit.guide));
  });

  const pick = async (id: GuidePart, source: string) => {
    const url = videos.get(source)?.url;
    if (!source || !url) return setClip(id, () => null);
    setAdding(id);
    const length = durations[source] ?? await readDuration(url);
    setAdding(null);
    if (length !== null) noteDuration(source, length);
    setClip(id, () => draftClip(id, source, 0, Math.floor(Math.min(length ?? FIRST_SECONDS, FIRST_SECONDS) * 100) / 100));
  };

  const saveDraft = async () => {
    const { id } = await save.mutateAsync({ ...input, id: editId ?? undefined });
    setEditId(id);
    setSavedAs(JSON.stringify(input));
    await Promise.all([utils.clipEdit.list.invalidate(), utils.clipEdit.get.invalidate({ id })]);
    return id;
  };
  const onSave = () => attempt(async () => { await saveDraft(); setNotice('Saved. You can come back and finish it later.'); });
  const onExport = () => attempt(async () => {
    const id = unsaved || !editId ? await saveDraft() : editId;
    const made = await startExport.mutateAsync({ id });
    if (utils.clipEdit.exports.getData({ id })?.some((row) => row.id === made.id && row.status === 'READY')) {
      setNotice('Nothing has changed since this video was made. It is below.');
    }
    await utils.clipEdit.exports.invalidate({ id });
  });
  const onDelete = () => attempt(async () => {
    if (!editId || !window.confirm('Delete this UGC video and the finished videos made from it? This cannot be undone. If you handed one in, your instructor will no longer be able to watch it. Your original videos are not deleted.')) return;
    await remove.mutateAsync({ id: editId });
    show(null, emptyUgc());
    await Promise.all([utils.clipEdit.list.invalidate(), utils.clipEdit.clips.invalidate()]);
  });

  return (
    <div className="min-h-screen bg-[var(--noc-page)]">
      <Navbar />
      <main className="mx-auto max-w-4xl px-4 py-10">
        <h1 className="text-3xl font-black text-[var(--noc-t1)]">UGC video</h1>
        <p className="mt-2 max-w-2xl text-sm text-[var(--noc-t4)]">
          Show something you really use, in your own words. Write five short lines, add a video for each, and Raivstream joins them. 20 to 30 seconds is a good length.
        </p>

        {mine.isLoading && <p role="status" className="mt-6 text-sm text-[var(--noc-t4)]">Loading…</p>}
        {mine.error && !mine.data && <p role="alert" className="mt-6 text-sm font-semibold text-[var(--noc-pink-tint)]">This page could not be loaded. Refresh to try again.</p>}

        {edits.length > 0 && (
          <div className="mt-6 flex flex-wrap items-end gap-3">
            <div className="min-w-0 flex-1">
              <label htmlFor="edit" className="mb-1 block text-xs text-[var(--noc-t4)]">My UGC videos</label>
              <select
                id="edit"
                value={editId ?? ''}
                disabled={busy}
                onChange={(event) => { if (event.target.value) void open(event.target.value); else if (mayLeave()) show(null, emptyUgc()); }}
                className="w-full rounded-lg border border-[var(--noc-hairline)] bg-[var(--noc-page)] px-3 py-2.5 text-base text-[var(--noc-t1)]"
              >
                <option value="">New video</option>
                {edits.map((edit) => <option key={edit.id} value={edit.id}>{edit.title}</option>)}
              </select>
            </div>
            {editId && <button type="button" disabled={busy} onClick={() => void onDelete()} className="noc-btn-outline px-4">Delete</button>}
          </div>
        )}

        {limits && (
          <>
            <label htmlFor="title" className="mb-1 mt-6 block text-xs text-[var(--noc-t4)]">What is it about?</label>
            <input
              id="title"
              value={draft.title}
              maxLength={limits.maxTitleLength}
              placeholder="My lunch boxes"
              onChange={(event) => change({ title: event.target.value })}
              className="w-full rounded-lg border border-[var(--noc-hairline)] bg-transparent px-3 py-2.5 text-base text-[var(--noc-t1)]"
            />
            <p className="mt-4 text-sm text-[var(--noc-t4)]">
              To use a phone video, <Link href="/upload" target="_blank" className="underline">upload it first</Link> and untick Public to keep it out of the feed.
              For an AI clip, use <Link href="/generate" target="_blank" className="underline">AI Studio</Link>.
              {library.data?.length === 0 && ' You have no finished videos yet.'}
            </p>
            {library.error && <p role="alert" className="mt-2 text-sm text-[var(--noc-pink-tint)]">Your videos could not be loaded. Refresh the page to try again.</p>}

            <ol className="mt-4 space-y-4">
              {GUIDE_PARTS.map((part, index) => {
                const clip = draft.clips[part.id];
                return (
                  <UgcPart
                    key={part.id}
                    id={part.id}
                    name={part.name}
                    number={index + 1}
                    optional={'optional' in part}
                    words={draft.words[part.id]}
                    clip={clip}
                    video={clip ? videos.get(clip.source) : undefined}
                    videos={library.data ?? []}
                    adding={adding !== null}
                    duration={clip ? durations[clip.source] : undefined}
                    limits={limits}
                    onWords={(words) => change({ words: { ...draft.words, [part.id]: words } })}
                    onPick={(source) => void pick(part.id, source)}
                    onChange={(next) => setClip(part.id, (before) => before && { ...before, ...next })}
                    onDuration={(seconds) => clip && noteDuration(clip.source, seconds)}
                  />
                );
              })}
            </ol>

            <section className="mt-6 space-y-4 rounded-2xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] p-4 text-sm text-[var(--noc-t2)]">
              <h2 className="text-base font-bold text-[var(--noc-t1)]">Be open about it</h2>
              <fieldset>
                <legend className="mb-2">Were you paid, or given it free?</legend>
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {PAID.map(({ id, label: text }) => (
                    <label key={id} className="flex items-center gap-2">
                      <input type="radio" name="paid" checked={draft.paid === id} onChange={() => change({ paid: id })} />
                      {text}
                    </label>
                  ))}
                </div>
              </fieldset>
              {needsBrand && (
                <div>
                  <label htmlFor="brand" className="mb-1 block">{draft.paid === 'PAID' ? 'Who is paying you?' : 'Who gave it to you?'}</label>
                  <input
                    id="brand"
                    value={draft.brand}
                    maxLength={MAX_BRAND_LENGTH}
                    onChange={(event) => change({ brand: event.target.value })}
                    className="w-full max-w-sm rounded-lg border border-[var(--noc-hairline)] bg-transparent px-3 py-2 text-base text-[var(--noc-t1)]"
                  />
                </div>
              )}
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={draft.usedIt} onChange={(event) => change({ usedIt: event.target.checked })} />
                I have used it myself, and what I say is true.
              </label>
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={draft.aiInUploads} onChange={(event) => change({ aiInUploads: event.target.checked })} />
                One of the videos I uploaded was made with AI.
              </label>
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={draft.captions} onChange={(event) => change({ captions: event.target.checked })} />
                Show my lines as captions. Many people watch without sound.
              </label>
              <p>
                {label
                  ? <>This label will show on the whole video: <strong className="text-[var(--noc-t1)]">{label}</strong></>
                  : 'A label is added to the video if you were paid, were given it free, or used an AI clip.'}
              </p>
            </section>

            <div className="mt-6 rounded-2xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] p-4">
              <p className="mb-3 text-sm text-[var(--noc-t2)]">{formatSeconds(draftSeconds(clips))} of {GUIDE_MAX_SECONDS} seconds. Making the video is free.</p>
              {todo.length > 0 && (
                <div className="mb-4 text-sm text-[var(--noc-t4)]">
                  <p className="font-semibold text-[var(--noc-t2)]">Still to do</p>
                  <ul className="mt-1 list-disc pl-5">{todo.map((item) => <li key={item}>{item}</li>)}</ul>
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <button type="button" className="noc-btn-outline" disabled={busy || cannotSave !== null || !unsaved} onClick={() => void onSave()}>
                  {save.isPending ? 'Saving…' : 'Save for later'}
                </button>
                <button type="button" className="noc-btn-primary" disabled={busy || todo.length > 0} onClick={() => void onExport()}>
                  {startExport.isPending ? 'Starting…' : 'Make the video'}
                </button>
              </div>
              {notice && <p role="status" className="mt-3 text-sm text-[var(--noc-t2)]">{notice}</p>}
              {error && <p role="alert" className="mt-3 text-sm font-semibold text-[var(--noc-pink-tint)]">{error}</p>}
            </div>

            {editId && <ClipExports editId={editId} title={draft.title} />}
          </>
        )}
      </main>
    </div>
  );
}
