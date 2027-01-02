/** The credit packs on sale, and what each costs. No other imports: the website's pages use this too. */
export const CREDIT_PACKAGES = [
  { credits: 1_000,  amountKobo:  100_000, label: '1,000 credits',  tag: 'starter' },
  { credits: 5_000,  amountKobo:  450_000, label: '5,000 credits',  tag: 'popular', saving: '10% off' },
  { credits: 10_000, amountKobo:  800_000, label: '10,000 credits', tag: 'pro',     saving: '20% off' },
] as const;
