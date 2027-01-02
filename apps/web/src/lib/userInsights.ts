/** Naira from kobo, as admins read it. */
export const naira = (kobo: number) => `₦${(kobo / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;

/** What a person paid for credits. A purchase that matches no pack has no known price, so it is named, not guessed. */
export function paidLabel(user: { paidKobo: number; purchases: number; unpricedPurchases: number }): string {
  if (user.purchases === 0) return '—';
  if (user.unpricedPurchases === user.purchases) return 'Price unknown';
  return user.unpricedPurchases > 0 ? `${naira(user.paidKobo)} + ${user.unpricedPurchases} unknown` : naira(user.paidKobo);
}

/** "Viewer plan, active", or null for someone who never subscribed. */
export function subscriptionLabel(user: { subscriptionTier: string | null; subscriptionStatus: string | null }): string | null {
  if (!user.subscriptionTier || !user.subscriptionStatus) return null;
  const plan = user.subscriptionTier.charAt(0) + user.subscriptionTier.slice(1).toLowerCase();
  return `${plan} plan, ${user.subscriptionStatus.replace(/_/g, ' ')}`;
}
