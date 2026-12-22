import { isPaymentReturn } from '@/lib/checkout';

/** Décide où mène un lien « zemi://… » ouvert depuis l'extérieur. null : l'écran ne change pas. */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  // Retour de la banque après une validation 3-D Secure : le paiement reprend tout seul.
  if (isPaymentReturn(path)) return initial ? '/parcels' : null;
  // Retour d'une page Stripe ouverte par-dessus l'application : elle se referme toute seule.
  if (!initial && path.includes('account?from=')) return null;
  return path;
}
