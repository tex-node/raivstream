/** A cast member's picture, or their initial when a private photo cannot be opened. */
export function CastPortrait({ name, url }: { name: string; url: string | null }) {
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="" className="aspect-[3/4] w-full rounded-lg object-cover" />
  ) : (
    <span aria-hidden className="flex aspect-[3/4] w-full items-center justify-center rounded-lg bg-[rgba(233,233,237,0.08)] text-2xl font-black text-[var(--noc-t4)]">
      {name.charAt(0).toUpperCase()}
    </span>
  );
}
