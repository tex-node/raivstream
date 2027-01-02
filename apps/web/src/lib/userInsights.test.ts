import { describe, expect, it } from 'vitest';
import { paidLabel, subscriptionLabel } from './userInsights';

describe('what admins read about payments', () => {
  it('never guesses the price of an unknown purchase', () => {
    expect(paidLabel({ paidKobo: 0, purchases: 0, unpricedPurchases: 0 })).toBe('—');
    expect(paidLabel({ paidKobo: 550_000, purchases: 2, unpricedPurchases: 0 })).toBe('₦5,500');
    expect(paidLabel({ paidKobo: 100_000, purchases: 2, unpricedPurchases: 1 })).toBe('₦1,000 + 1 unknown');
    expect(paidLabel({ paidKobo: 0, purchases: 1, unpricedPurchases: 1 })).toBe('Price unknown');
  });

  it('names the plan and its state', () => {
    expect(subscriptionLabel({ subscriptionTier: 'VIEWER', subscriptionStatus: 'past_due' })).toBe('Viewer plan, past due');
    expect(subscriptionLabel({ subscriptionTier: null, subscriptionStatus: null })).toBeNull();
  });
});
