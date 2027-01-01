import { trpc } from '@/lib/trpc';

/** A link to a recording, or the private reference of an uploaded one. */
const AUDIO_URL = /^(?:https?|raiv-private):\/\/\S+\.(mp3|wav|m4a|aac|ogg)(\?\S*)?$/i;

/**
 * The price of an avatar for this recording. An avatar is charged for the length of its audio, so the
 * server measures the file; until it has, there is no price to show and nothing should be submitted.
 */
export function useAvatarQuote(audioUrl: string, options: { enabled: boolean; flatCredits: number | null }) {
  const url = audioUrl.trim();
  const query = trpc.generation.avatarQuote.useQuery(
    { audioUrl: url },
    { enabled: options.enabled && AUDIO_URL.test(url), retry: false, staleTime: 5 * 60_000, refetchOnWindowFocus: false },
  );
  const prices = query.data?.creditsByResolution;
  const perSecond = Boolean(prices);
  return {
    /** Null until the recording is measured. */
    credits: query.data ? (prices ? Object.values(prices)[0] ?? null : options.flatCredits) : null,
    /** The per-second total the user agrees to; undefined while the flat price applies. */
    acceptedCredits: perSecond ? Object.values(prices!)[0] : undefined,
    seconds: query.data?.seconds ?? null,
    isMeasuring: query.isFetching,
    error: query.error?.message ?? null,
  };
}
