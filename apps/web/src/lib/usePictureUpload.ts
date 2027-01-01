import { useState } from 'react';
import { trpc } from '@/lib/trpc';

const MAX_BYTES = 10 * 1024 * 1024;
/** Leaving HEIC out makes an iPhone hand over a JPEG instead. */
export const PICTURE_ACCEPT = 'image/jpeg,image/png,image/webp';

/** An upload is a private reference, not an address: nothing can open it except the server. */
export const isPrivateUpload = (value: string) => value.startsWith('raiv-private:');

/** Sends a picture straight to private storage and returns its reference, or null with `error` set. */
export function usePictureUpload() {
  const request = trpc.generation.requestPictureUpload.useMutation();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const upload = async (file: File): Promise<string | null> => {
    setError(null);
    if (!PICTURE_ACCEPT.split(',').includes(file.type)) {
      setError('Use a JPG, PNG or WebP picture.');
      return null;
    }
    if (file.size > MAX_BYTES) {
      setError('The picture must be under 10 MB.');
      return null;
    }
    setUploading(true);
    try {
      const { uploadUrl, ref } = await request.mutateAsync({
        contentType: file.type as 'image/jpeg' | 'image/png' | 'image/webp',
        fileSizeBytes: file.size,
      });
      const put = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
      if (!put.ok) throw new Error(`Upload failed (${put.status}). Please try again.`);
      return ref;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Upload failed. Please try again.');
      return null;
    } finally {
      setUploading(false);
    }
  };

  return { upload, uploading, error };
}
