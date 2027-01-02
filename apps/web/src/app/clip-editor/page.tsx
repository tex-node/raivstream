'use client';

/** Clip editor: put your own phone and AI videos in order, trim them, add captions, and export one video. */

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Navbar } from '@/components/layout/Navbar';
import { ClipCard } from '@/components/clips/ClipCard';
import { ClipExports } from '@/components/clips/ClipExports';
import { trpc } from '@/lib/trpc';
import { draftProblem, draftSeconds, emptyDraft, errorText, formatSeconds, moveClip, toInput, type ClipShape, type Draft, type DraftClip } from '@/lib/clipEditor';

const SHAPES: Array<{ id: ClipShape; label: string }> = [
  { id: 'PORTRAIT', label: 'Tall (phone)' },
  { id: 'SQUARE', label: 'Square' },
  { id: 'LANDSCAPE', label: 'Wide' },
];
const LINK_REFRESH_MS = 8 * 60_000;

let keys = 0;
const newKey = () => `clip-${(keys += 1)}`;

/** Null when this browser cannot open the file, which some phone videos do. The export may still manage it. */
const readDuration = (url: string) => new Promise<number | null>((resolve) => {
  const video = document.createElement('video');
  const finish = (value: number | null) => { clearTimeout(timer); video.removeAttribute('src'); resolve(value); };
  const timer = setTimeout(() => finish(null), 15_000);
  video.preload = 'metadata';
  video.onloadedmetadata = () => finish(Number.isFinite(video.duration) ? video.duration : null);
  video.onerror = () => finish(null);
  video.src = url;
});

export default function ClipEditorPage() {
  const utils = trpc.useUtils();
  const [editId, setEditId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [savedAs, setSavedAs] = useState(() => JSON.stringify(toInput(emptyDraft())));
  const [durations, setDurations] = useState<Record<string, number>>({});
  const [adding, setAdding] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mine = trpc.clipEdit.list.useQuery();
  // Links to private videos last ten minutes, so an open page gets new ones before that.
  const library = trpc.clipEdit.clips.useQuery(undefined, { refetchInterval: LINK_REFRESH_MS });
  const current = trpc.clipEdit.get.useQuery({ id: editId ?? '' }, { enabled: editId !== null, refetchInterval: LINK_REFRESH_MS });
  const save = trpc.clipEdit.save.useMutation();
  const startExport = trpc.clipEdit.export.useMutation();
  const remove = trpc.clipEdit.delete.useMutation();

  const videos = useMemo(
    () => new Map([...(current.data?.videos ?? []), ...(library.data ?? [])].map((video) => [video.source, video])),
    [current.data, library.data],
  );
  const limits = mine.data?.limits;
  const input = toInput(draft);
  const unsaved = JSON.stringify(input) !== savedAs;
  const busy = save.isPending || startExport.isPending || remove.isPending;
  const problem = limits ? draftProblem(draft, durations, limits) : null;

  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  const change = (next: Partial<Draft>) => { setNotice(null); setError(null); setDraft((before) => ({ ...before, ...next })); };
  const changeClips = (update: (clips: DraftClip[]) => DraftClip[]) => {
    setNotice(null);
    setError(null);
    setDraft((before) => ({ ...before, clips: update(before.clips) }));
  };
  const noteDuration = (source: string, seconds: number) =>
    setDurations((before) => (before[source] === seconds ? before : { ...before, [source]: seconds }));
  const attempt = async (work: () => Promise<void>) => {
    setError(null);
    setNotice(null);
    try { await work(); } catch (failure) { setError(errorText(failure as Error)); }
  };

  const show = (id: string | null, next: Draft) => {
    setEditId(id);
    setDraft(next);
    setSavedAs(JSON.stringify(toInput(next)));
    setError(null);
    setNotice(null);
  };
  const mayLeave = () => !unsaved || window.confirm('Leave this video without saving your changes?');

  const open = (id: string) => attempt(async () => {
    if (!mayLeave()) return;
    const edit = await utils.clipEdit.get.fetch({ id });
    show(id, {
      title: edit.title,
      shape: edit.shape as ClipShape,
      clips: edit.clips.map((clip) => ({ ...clip, key: newKey(), start: String(clip.start), end: String(clip.end) })),
    });
  });

  const addClip = async (source: string, url: string) => {
    setAdding(source);
    const length = durations[source] ?? await readDuration(url);
    setAdding(null);
    if (length !== null) noteDuration(source, length);
    const end = Math.floor(Math.min(length ?? 5, limits?.maxTotalSeconds ?? 180) * 100) / 100;
    changeClips((clips) => [...clips, { key: newKey(), source, start: '0', end: String(end), caption: '' }]);
    if (length === null) setNotice('This browser cannot read that video’s length, so 5 seconds were kept. Set the end yourself. The finished video may still work.');
  };

  const saveDraft = async () => {
    const { id } = await save.mutateAsync({ ...input, id: editId ?? undefined });
    setEditId(id);
    setSavedAs(JSON.stringify(input));
    await Promise.all([utils.clipEdit.list.invalidate(), utils.clipEdit.get.invalidate({ id })]);
    return id;
  };
  const onSave = () => attempt(async () => { await saveDraft(); setNotice('Saved.'); });
  const onExport = () => attempt(async () => {
    const id = unsaved || !editId ? await saveDraft() : editId;
    const made = await startExport.mutateAsync({ id });
    if (utils.clipEdit.exports.getData({ id })?.some((row) => row.id === made.id && row.status === 'READY')) {
      setNotice('Nothing has changed since this video was made. It is below.');
    }
    await utils.clipEdit.exports.invalidate({ id });
  });
  const onDelete = () => attempt(async () => {
    if (!editId || !window.confirm('Delete this edit and the finished videos made from it? This cannot be undone. If you handed one in, your instructor will no longer be able to watch it. Your original videos are not deleted.')) return;
    await remove.mutateAsync({ id: editId });
    show(null, emptyDraft());
    await Promise.all([utils.clipEdit.list.invalidate(), utils.clipEdit.clips.invalidate()]);
  });

  return (
    <div className="min-h-screen bg-[var(--noc-page)]">
      <Navbar />
      <main className="mx-auto max-w-4xl px-4 py-10">
        <h1 className="text-3xl font-black text-[var(--noc-t1)]">Clip editor</h1>
        <p className="mt-2 max-w-2xl text-sm text-[var(--noc-t4)]">
          Join your phone videos and AI videos into one. Choose the order, trim each clip, add captions, then export.
        </p>

        {mine.isLoading && <p role="status" className="mt-6 text-sm text-[var(--noc-t4)]">Loading…</p>}
        {mine.error && !mine.data && <p role="alert" className="mt-6 text-sm font-semibold text-[var(--noc-pink-tint)]">The editor could not be loaded. Refresh the page to try again.</p>}

        {(mine.data?.edits.length ?? 0) > 0 && (
          <div className="mt-6 flex flex-wrap items-end gap-3">
            <div className="min-w-0 flex-1">
              <label htmlFor="edit" className="mb-1 block text-xs text-[var(--noc-t4)]">My edits</label>
              <select
                id="edit"
                value={editId ?? ''}
                disabled={busy}
                onChange={(event) => { if (event.target.value) void open(event.target.value); else if (mayLeave()) show(null, emptyDraft()); }}
                className="w-full rounded-lg border border-[var(--noc-hairline)] bg-[var(--noc-page)] px-3 py-2.5 text-base text-[var(--noc-t1)]"
              >
                <option value="">New video</option>
                {mine.data?.edits.map((edit) => <option key={edit.id} value={edit.id}>{edit.title}</option>)}
              </select>
            </div>
            {editId && <button type="button" disabled={busy} onClick={() => void onDelete()} className="noc-btn-outline px-4">Delete</button>}
          </div>
        )}

        {limits && (
          <>
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="title" className="mb-1 block text-xs text-[var(--noc-t4)]">Name</label>
                <input
                  id="title"
                  value={draft.title}
                  maxLength={limits.maxTitleLength}
                  onChange={(event) => change({ title: event.target.value })}
                  className="w-full rounded-lg border border-[var(--noc-hairline)] bg-transparent px-3 py-2.5 text-base text-[var(--noc-t1)]"
                />
              </div>
              <fieldset>
                <legend className="mb-1 text-xs text-[var(--noc-t4)]">Shape (edges are cut off to fit)</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-2 py-2.5">
                  {SHAPES.map(({ id, label }) => (
                    <label key={id} className="flex items-center gap-2 text-sm text-[var(--noc-t2)]">
                      <input type="radio" name="shape" checked={draft.shape === id} onChange={() => change({ shape: id })} />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>

            {draft.clips.length > 0 && (
              <ol className="mt-6 space-y-4">
                {draft.clips.map((clip, index) => (
                  <ClipCard
                    key={clip.key}
                    clip={clip}
                    index={index}
                    count={draft.clips.length}
                    shape={draft.shape}
                    video={videos.get(clip.source)}
                    duration={durations[clip.source]}
                    limits={limits}
                    onChange={(next) => changeClips((clips) => clips.map((item) => (item.key === clip.key ? { ...item, ...next } : item)))}
                    onMove={(by) => changeClips((clips) => moveClip(clips, index, by))}
                    onRemove={() => changeClips((clips) => clips.filter((item) => item.key !== clip.key))}
                    onDuration={(seconds) => noteDuration(clip.source, seconds)}
                  />
                ))}
              </ol>
            )}

            <section className="mt-8">
              <h2 className="text-lg font-bold text-[var(--noc-t1)]">Add a clip</h2>
              <p className="mb-3 mt-1 text-sm text-[var(--noc-t4)]">
                To use a phone video, <Link href="/upload" className="underline">upload it first</Link>. Untick Public there to keep it out of the feed.
              </p>
              {library.isLoading && <p className="text-sm text-[var(--noc-t4)]">Loading your videos…</p>}
              {library.error && <p role="alert" className="text-sm text-[var(--noc-pink-tint)]">Your videos could not be loaded. Refresh the page to try again.</p>}
              {library.data?.length === 0 && <p className="text-sm text-[var(--noc-t4)]">You have no finished videos yet.</p>}
              <ul className="max-h-80 space-y-2 overflow-y-auto">
                {library.data?.map((video) => (
                  <li key={video.source} className="flex items-center gap-3 rounded-xl border border-[var(--noc-hairline)] p-2">
                    <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-black">
                      {video.thumbnailUrl
                        // eslint-disable-next-line @next/next/no-img-element
                        ? <img src={video.thumbnailUrl} alt="" className="h-full w-full object-cover" />
                        : <video src={video.url} preload="metadata" muted playsInline aria-hidden="true" tabIndex={-1} className="h-full w-full object-cover" />}
                    </div>
                    <p className="min-w-0 flex-1 text-sm text-[var(--noc-t1)]">
                      <span className="block truncate">{video.title}</span>
                      <span className="text-xs text-[var(--noc-t5)]">{video.madeIn}, {new Date(video.createdAt).toLocaleDateString()}</span>
                    </p>
                    <button
                      type="button"
                      disabled={adding !== null || draft.clips.length >= limits.maxClips}
                      onClick={() => void addClip(video.source, video.url)}
                      aria-label={`Add ${video.title}`}
                      className="min-h-[40px] rounded-lg border border-[var(--noc-hairline)] px-4 text-sm font-semibold text-[var(--noc-t1)] disabled:opacity-50"
                    >
                      {adding === video.source ? 'Adding…' : 'Add'}
                    </button>
                  </li>
                ))}
              </ul>
            </section>

            <div className="mt-8 rounded-2xl border border-[var(--noc-hairline)] bg-[var(--noc-card)] p-4">
              <p className="mb-3 text-sm text-[var(--noc-t2)]">
                {draft.clips.length} of {limits.maxClips} clips, {formatSeconds(draftSeconds(draft.clips))} of {limits.maxTotalSeconds / 60} minutes. Exporting is free.
              </p>
              {draft.clips.length > 0 && problem && <p className="mb-3 text-sm text-[var(--noc-pink-tint)]">{problem}</p>}
              <div className="grid gap-3 sm:grid-cols-2">
                <button type="button" className="noc-btn-outline" disabled={busy || problem !== null || !unsaved} onClick={() => void onSave()}>
                  {save.isPending ? 'Saving…' : 'Save'}
                </button>
                <button type="button" className="noc-btn-primary" disabled={busy || problem !== null} onClick={() => void onExport()}>
                  {startExport.isPending ? 'Starting…' : 'Export video'}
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
