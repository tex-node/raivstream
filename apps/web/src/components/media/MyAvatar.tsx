'use client';

import { useState } from 'react';
import { trpc } from '@/lib/trpc';
import { isPrivateUpload } from '@/lib/usePictureUpload';

/**
 * Photos a person has kept of themselves: pick one, save the one just uploaded, or delete them.
 * `canSave` is off where the picture is usually a product or a place instead of the person.
 */
export function MyAvatar({
  value,
  onChange,
  canSave,
  onDeletedAll,
}: {
  value: string;
  onChange: (ref: string) => void;
  canSave: boolean;
  /** Recordings are deleted too, so a page holding one must let it go. */
  onDeletedAll?: () => void;
}) {
  const utils = trpc.useUtils();
  const refresh = () => utils.savedAvatar.list.invalidate();
  // A preview link lasts 10 minutes, so an open page fetches new ones before that.
  const saved = trpc.savedAvatar.list.useQuery(undefined, { retry: false, refetchInterval: 8 * 60_000 });
  const save = trpc.savedAvatar.save.useMutation({ onSettled: refresh });
  const remove = trpc.savedAvatar.delete.useMutation({ onSettled: refresh });
  const removeAll = trpc.savedAvatar.deleteAllUploads.useMutation({ onSettled: refresh });
  // Agreement belongs to one photo, so choosing another picture asks again.
  const [agreedTo, setAgreedTo] = useState<string | null>(null);

  if (!saved.data) return null;
  const { avatars, consentText, max } = saved.data;
  const busy = save.isPending || remove.isPending || removeAll.isPending;
  const offerSave = canSave && isPrivateUpload(value) && !avatars.some((avatar) => avatar.pictureRef === value);
  const error = save.error ?? remove.error ?? removeAll.error;
  const clearErrors = () => { save.reset(); remove.reset(); removeAll.reset(); };

  const deleteOne = (avatar: { id: string; pictureRef: string }) => {
    if (!window.confirm('Delete this photo from Raivstream? You are also removed from My cast and from any film or story role played by this photo. This cannot be undone. Finished videos are not deleted.')) return;
    clearErrors();
    remove.mutate({ id: avatar.id }, { onSuccess: () => { if (value === avatar.pictureRef) onChange(''); } });
  };
  const deleteAll = () => {
    if (!window.confirm('Delete every photo and recording you uploaded for Avatar and AI Studio? Your photos are also removed from My cast and from any film or story role. This cannot be undone. Finished videos and pictures added to a New film are not deleted.')) return;
    clearErrors();
    removeAll.mutate(undefined, {
      onSuccess: () => {
        if (isPrivateUpload(value)) onChange('');
        onDeletedAll?.();
      },
    });
  };

  return (
    <div className="mb-3">
      {avatars.length > 0 && (
        <>
          <p className="mb-2 text-sm font-semibold text-[var(--noc-t1)]">My avatar</p>
          <ul className="mb-3 flex flex-wrap gap-3">
            {avatars.map((avatar, index) => {
              const name = `Saved photo ${index + 1}`;
              const selected = avatar.pictureRef === value;
              return (
                <li key={avatar.id} className="w-20 text-center">
                  <button
                    type="button"
                    aria-label={`Use ${name.toLowerCase()}`}
                    aria-pressed={selected}
                    onClick={() => onChange(avatar.pictureRef)}
                    className={`flex h-20 w-20 items-center justify-center overflow-hidden rounded-xl border-2 text-xs text-[var(--noc-t4)] ${selected ? 'border-[var(--noc-magenta)]' : 'border-[var(--noc-hairline)]'}`}
                  >
                    {avatar.previewUrl
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={avatar.previewUrl} alt={name} className="h-full w-full object-cover" />
                      : name}
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${name.toLowerCase()}`}
                    disabled={busy}
                    onClick={() => deleteOne(avatar)}
                    className="mt-1 text-xs text-[var(--noc-t5)] underline disabled:opacity-50"
                  >
                    Delete
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {offerSave && avatars.length < max && (
        <div className="mb-3 rounded-xl border border-[var(--noc-hairline)] p-3">
          <label className="flex items-start gap-2 text-sm text-[var(--noc-t1)]">
            <input
              type="checkbox"
              checked={agreedTo === value}
              onChange={(event) => setAgreedTo(event.target.checked ? value : null)}
              className="mt-0.5"
            />
            <span>{consentText}</span>
          </label>
          <button
            type="button"
            disabled={agreedTo !== value || busy}
            onClick={() => { clearErrors(); save.mutate({ pictureRef: value, consentText }); }}
            className="mt-2 rounded-lg border border-[var(--noc-hairline)] px-3 py-1.5 text-sm font-semibold text-[var(--noc-t1)] disabled:opacity-50"
          >
            {save.isPending ? 'Saving…' : 'Save as My avatar'}
          </button>
        </div>
      )}

      {canSave && (
        <button type="button" disabled={busy} onClick={deleteAll} className="text-xs text-[var(--noc-t5)] underline disabled:opacity-50">
          {removeAll.isPending ? 'Deleting…' : 'Delete all my uploads'}
        </button>
      )}
      {removeAll.isSuccess && <p role="status" className="mt-1 text-xs text-[var(--noc-t4)]">Your photos and recordings are deleted.</p>}
      {error && <p role="alert" className="mt-1 text-xs font-semibold text-[var(--noc-magenta)]">{error.message}</p>}
    </div>
  );
}
