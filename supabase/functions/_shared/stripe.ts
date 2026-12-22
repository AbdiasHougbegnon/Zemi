import Stripe from 'npm:stripe@23.4.0';
import { type Admin, call, secret } from './server.ts';

export { Stripe };

let client: Stripe | undefined;
export const stripe = () =>
  client ??= new Stripe(secret('STRIPE_SECRET_KEY'), {
    httpClient: Stripe.createFetchHttpClient(),
    maxNetworkRetries: 2,
  });

/** Enregistre un paiement encaissé. Sans effet s'il l'était déjà. */
export function recordPayment(db: Admin, intent: Stripe.PaymentIntent): Promise<string> {
  const charge = intent.latest_charge;
  return call<string>(db, 'svc_payment_succeeded', {
    p_intent: intent.id,
    p_charge: typeof charge === 'string' ? charge : charge?.id,
    p_amount: intent.amount_received,
  });
}

/** Reporte l'état d'une vérification d'identité dans la base et le renvoie. */
export async function recordIdentity(db: Admin, sessionId: string, user: string): Promise<string> {
  const session = await stripe().identity.verificationSessions.retrieve(sessionId, { expand: ['verified_outputs'] });
  if (session.status === 'verified') {
    await call(db, 'svc_identity_result', {
      p_user: user,
      p_session: session.id,
      p_verified: true,
      p_first: session.verified_outputs?.first_name ?? null,
      p_last: session.verified_outputs?.last_name ?? null,
    });
  } else if (session.status === 'processing') {
    await call(db, 'svc_identity_started', { p_user: user, p_session: session.id });
  } else if (session.last_error) {
    await call(db, 'svc_identity_result', {
      p_user: user, p_session: session.id, p_verified: false, p_first: null, p_last: null,
    });
  }
  return session.status;
}

/** Le voyageur peut-il recevoir de l'argent ? On demande à Stripe et on retient la réponse. */
export async function refreshPayouts(db: Admin, user: string, accountId: string): Promise<boolean> {
  const account = await stripe().v2.core.accounts.retrieve(accountId, { include: ['configuration.recipient'] });
  const status = account.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status;
  const enabled = status === 'active';
  await call(db, 'svc_set_payouts', { p_user: user, p_account: accountId, p_enabled: enabled });
  return enabled;
}
