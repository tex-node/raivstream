'use client';

import { useEffect, useState } from 'react';
import { isPrivateUpload, PICTURE_ACCEPT, usePictureUpload } from '@/lib/usePictureUpload';

/** Choose a picture, take one, or paste a link. Used wherever a video starts from a picture. */
export function PicturePicker({
  value,
  onChange,
  onUploadingChange,
  camera,
}: {
  value: string;
  onChange: (url: string) => void;
  onUploadingChange?: (uploading: boolean) => void;
  /** Which camera a phone opens: the front one for a selfie, the back one for a product. */
  camera: 'user' | 'environment';
}) {
  const { upload, uploading, error } = usePictureUpload();
  const [showLink, setShowLink] = useState(false);
  // An uploaded picture has no address to show, so the preview is the file still on this device.
  const [local, setLocal] = useState<{ ref: string; src: string } | null>(null);
  useEffect(() => () => { if (local) URL.revokeObjectURL(local.src); }, [local]);
  const uploaded = isPrivateUpload(value);
  const preview = uploaded ? (local?.ref === value ? local.src : null) : value;

  const choose = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    // Cleared so that choosing the same file again still counts as a change.
    input.value = '';
    if (!file) return;
    onUploadingChange?.(true);
    const ref = await upload(file);
    onUploadingChange?.(false);
    if (!ref) return;
    setLocal({ ref, src: URL.createObjectURL(file) });
    onChange(ref);
  };

  const buttonClass = `flex-1 cursor-pointer rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-page)] px-4 py-2.5 text-center text-sm font-semibold text-[var(--noc-t1)] focus-within:border-[var(--noc-magenta)] ${uploading ? 'pointer-events-none opacity-50' : ''}`;

  return (
    <div>
      {preview && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={preview} alt="The picture you chose" className="mb-3 max-h-48 rounded-xl object-contain" />
      )}
      {uploaded && !preview && (
        <p className="mb-3 text-sm text-[var(--noc-t4)]">Your picture is uploaded and ready to use.</p>
      )}
      <div className="flex gap-2">
        <label className={buttonClass}>
          {uploading ? 'Uploading…' : value ? 'Change picture' : 'Upload a picture'}
          <input type="file" accept={PICTURE_ACCEPT} disabled={uploading} onChange={(e) => void choose(e.currentTarget)} className="sr-only" />
        </label>
        <label className={`${buttonClass} sm:hidden`}>
          Take a photo
          <input type="file" accept={PICTURE_ACCEPT} capture={camera} disabled={uploading} onChange={(e) => void choose(e.currentTarget)} className="sr-only" />
        </label>
      </div>
      <p className="mt-1.5 text-xs text-[var(--noc-t6)]">JPG, PNG or WebP, up to 10 MB. Your upload is private.</p>
      {error && <p role="alert" className="mt-1 text-xs font-semibold text-[var(--noc-magenta)]">{error}</p>}
      <button type="button" onClick={() => setShowLink(!showLink)} className="mt-2 text-xs text-[var(--noc-t5)] underline">
        {showLink ? 'Hide the link box' : 'Or paste a link to a picture'}
      </button>
      {showLink && (
        <input
          type="url"
          aria-label="Link to a picture"
          value={uploaded ? '' : value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="https://example.com/picture.jpg"
          className="mt-2 w-full rounded-xl border border-[var(--noc-hairline)] bg-[var(--noc-page)] px-4 py-2.5 text-sm text-[var(--noc-t1)] outline-none focus:border-[var(--noc-magenta)]/60"
        />
      )}
    </div>
  );
}
