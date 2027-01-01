'use client';

import { useState } from 'react';
import { CastPicker } from '@/components/cast/CastPicker';
import { SaveToCast } from '@/components/cast/SaveToCast';
import { trpc } from '@/lib/trpc';

type Member = {
  name: string;
  description: string;
  approved: { id: string; url: string | null; fromElsewhere: boolean; fromLibrary: boolean } | null;
  making: boolean;
  error: string | null;
  pictures: Array<{ id: string; url: string; approved: boolean }>;
};

const quietButton =
  'rounded-lg border border-[rgba(233,233,237,0.2)] px-3 py-1.5 text-xs font-bold text-[var(--noc-t2)] disabled:opacity-50';

/** Whether production can start, for the buttons that start it. */
export function useCast(projectId: string) {
  return trpc.creative.cast.list.useQuery(
    { projectId },
    {
      enabled: Boolean(projectId),
      retry: false,
      refetchInterval: (query) => {
        const members = (query.state.data as { members: Member[] } | undefined)?.members ?? [];
        if (members.some((member) => member.making)) return 5000;
        // A photo of a real person is shown through a link that lasts 10 minutes.
        return members.some((member) => member.approved?.fromLibrary) ? 8 * 60_000 : false;
      },
    },
  );
}

function CastCard({ projectId, member, price, locked }: { projectId: string; member: Member; price: number | null; locked: boolean }) {
  const utils = trpc.useUtils();
  const refresh = () => Promise.all([
    utils.creative.cast.list.invalidate({ projectId }),
    utils.creative.project.get.invalidate({ projectId }),
    // The number of cast pictures is part of the film's price.
    utils.creative.production.invalidate(),
  ]);
  const make = trpc.creative.cast.makePicture.useMutation({ onSettled: refresh });
  const approve = trpc.creative.cast.approve.useMutation({ onSettled: refresh });
  const undo = trpc.creative.cast.undoApproval.useMutation({ onSettled: refresh });
  const cast = trpc.creative.cast.library.castInFilm.useMutation({ onSettled: refresh, onSuccess: () => setDraft(null) });
  const [draft, setDraft] = useState<string | null>(null);

  const making = make.isPending || member.making;
  const deciding = approve.isPending || undo.isPending || cast.isPending;
  const description = draft ?? member.description;
  const waiting = member.pictures.filter((picture) => !picture.approved);
  const error = make.error?.message ?? approve.error?.message ?? undo.error?.message ?? cast.error?.message ?? member.error;

  return (
    <article className="rounded-xl border border-[rgba(233,233,237,0.1)] bg-[rgba(233,233,237,0.03)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-black text-[var(--noc-t1)]">{member.name}</h3>
        <span className={`text-xs font-bold ${member.approved ? 'text-[var(--noc-blue)]' : 'text-[var(--noc-t4)]'}`}>
          {member.approved ? '✓ Approved' : waiting.length > 0 ? 'Choose a picture' : 'Needs a picture'}
        </span>
      </div>

      <ul className="mt-3 flex flex-wrap gap-3">
        {member.approved && (
          <li className="w-28 sm:w-32">
            {member.approved.url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={member.approved.url} alt={`${member.name}, approved`} className="aspect-[3/4] w-full rounded-lg border-2 border-[var(--noc-blue)] object-cover" />
            ) : (
              <p className="flex aspect-[3/4] w-full items-center justify-center rounded-lg border-2 border-[var(--noc-blue)] p-2 text-center text-xs text-[var(--noc-t4)]">Preview not available</p>
            )}
            {member.approved.fromLibrary && <p className="mt-2 text-xs text-[var(--noc-t4)]">From My cast</p>}
            {member.approved.fromElsewhere ? (
              <p className="mt-2 text-xs text-[var(--noc-t4)]">Approved in another of your projects</p>
            ) : (
              <button type="button" disabled={deciding || locked} onClick={() => undo.mutate({ projectId, name: member.name })} className={`mt-2 w-full ${quietButton}`}>
                {member.approved.fromLibrary ? 'Take out of this role' : 'Undo approval'}
              </button>
            )}
            {!member.approved.fromLibrary && <SaveToCast key={member.approved.id} assetId={member.approved.id} className={`mt-2 w-full ${quietButton}`} />}
          </li>
        )}
        {waiting.map((picture, index) => (
          <li key={picture.id} className="w-28 sm:w-32">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={picture.url} alt={`${member.name}, option ${index + 1}`} className="aspect-[3/4] w-full rounded-lg object-cover" />
            <button
              type="button"
              disabled={deciding || locked}
              onClick={() => approve.mutate({ projectId, assetId: picture.id })}
              aria-label={`Use option ${index + 1} for ${member.name}`}
              className="mt-2 w-full rounded-lg bg-[var(--noc-blue)] px-3 py-1.5 text-xs font-black text-[#0B0D12] disabled:opacity-50"
            >
              Use this one
            </button>
          </li>
        ))}
        {making && (
          <li className="flex aspect-[3/4] w-28 items-center justify-center sm:w-32 rounded-lg border border-dashed border-[rgba(233,233,237,0.2)] text-xs font-bold text-[var(--noc-t4)]" role="status">
            Making…
          </li>
        )}
      </ul>

      <label className="mt-3 block text-xs font-bold text-[var(--noc-t4)]">
        What {member.name} looks like
        <textarea
          value={description}
          onChange={(event) => setDraft(event.target.value)}
          maxLength={1000}
          rows={2}
          disabled={making || locked}
          className="mt-1 w-full rounded-lg border border-[rgba(233,233,237,0.16)] bg-[var(--noc-page)] px-3 py-2 text-sm font-normal text-[var(--noc-t2)]"
        />
      </label>
      <button
        type="button"
        disabled={making || locked || price === null}
        onClick={() => price !== null && make.mutate({ projectId, name: member.name, description: description.trim() || undefined, maxCredits: price })}
        className={`mt-2 ${quietButton}`}
      >
        {making ? 'Making…' : `${member.pictures.length > 0 || member.approved ? 'Make another picture' : 'Make a picture'}${price === null ? '' : ` · ${price.toLocaleString()} credits`}`}
      </button>
      <CastPicker role={member.name} disabled={making || deciding || locked} onPick={(memberId) => cast.mutate({ projectId, name: member.name, memberId })} className={`mt-2 ${quietButton}`} />
      {error && !making && <p role="alert" className="mt-2 text-sm text-[#e35d5d]">{error}</p>}
    </article>
  );
}

/** The Cast step: every main character needs an approved picture before the film can be made. */
export function CastPanel({ projectId }: { projectId: string }) {
  const castQuery = useCast(projectId);
  const cast = castQuery.data;

  if (castQuery.error) return <p role="alert" className="text-sm text-[#e35d5d]">{castQuery.error.message}</p>;
  if (!cast || cast.members.length === 0) return null;

  return (
    <section id="cast" className="rounded-2xl border border-[rgba(178,90,217,0.3)] bg-[rgba(178,90,217,0.05)] p-5">
      <p className="text-[10px] font-black uppercase tracking-widest text-[var(--noc-purple)]">Cast</p>
      <p className="mt-1 text-sm text-[var(--noc-t3)]">
        {cast.locked
          ? 'Your film is being made with these pictures. You can change them when it finishes.'
          : 'Choose how each character looks. Every scene follows the picture you approve, so the film can start once everyone has one.'}
      </p>
      {cast.price === null && <p className="mt-2 text-sm text-[#e35d5d]">New cast pictures are not available right now.</p>}
      <div className="mt-4 grid gap-3">
        {cast.members.map((member) => (
          <CastCard key={member.name} projectId={projectId} member={member} price={cast.price} locked={cast.locked} />
        ))}
      </div>
      {cast.wordsOnly.length > 0 && (
        <p className="mt-3 text-xs text-[var(--noc-t4)]">
          A film can follow four pictures. {cast.wordsOnly.join(', ')} will be drawn from the written description, so their look may vary between scenes.
        </p>
      )}
    </section>
  );
}
