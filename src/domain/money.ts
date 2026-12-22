export type Fees = { fee_bps: number; fee_min_cents: number };
export type Quote = { base: number; fee: number; total: number };

/** Même calcul que private.service_fee() côté serveur, qui refuse tout autre montant. */
export function quote(kg: number, priceCents: number, fees: Fees): Quote {
  const base = kg * priceCents;
  const fee = Math.max(fees.fee_min_cents, Math.round((base * fees.fee_bps) / 10_000));
  return { base, fee, total: base + fee };
}

const group = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, '\u00a0');

/** 4200 → « 42 € », 4950 → « 49,50 € » */
export function euros(cents: number): string {
  const rest = cents % 100;
  return `${group(Math.floor(cents / 100))}${rest ? `,${String(rest).padStart(2, '0')}` : ''}\u00a0€`;
}

/** Parité fixe : 1 € = 655,957 francs CFA. */
export function francs(cents: number): string {
  return `${group(Math.round(cents * 6.55957))}\u00a0FCFA`;
}

/** 500 → « 5 % », 250 → « 2,5 % » */
export const percent = (bps: number) => `${String(bps / 100).replace('.', ',')}\u00a0%`;
