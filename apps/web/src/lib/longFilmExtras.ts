/** The label and state of a paid extra's button. It can only be pressed once its price is on it. */
export function extraButton(
  name: 'narration' | 'music',
  extra: { credits: number | null; done: boolean; scenes?: number } | undefined,
): { label: string; credits: number | null } {
  const title = name === 'narration' ? 'Narration' : 'Music';
  if (!extra) return { label: `Add ${name}`, credits: null };
  if (extra.done) return { label: `${title} added`, credits: null };
  if (extra.scenes === 0) return { label: 'No narration to add', credits: null };
  if (extra.credits === null) return { label: `${title} unavailable`, credits: null };
  return { label: `Add ${name} · ${extra.credits.toLocaleString()} credits`, credits: extra.credits };
}
