// Tout ce qu'une personne connectée demande à Stripe : payer, prouver son identité, être payée.
import { type Admin, call, Refusal, reply, secret, withSupabase } from '../_shared/server.ts';
import { recordIdentity, recordPayment, refreshPayouts, stripe } from '../_shared/stripe.ts';

type User = { id: string; email?: string };
type Payment = { state: 'payable' | 'paid' | 'closed'; total_cents: number; payment_intent_id: string | null; kg: number };

const returnUrl = (to: string) => `${secret('SUPABASE_URL')}/functions/v1/return?to=${to}`;

/** Prépare le paiement. Le montant vient toujours de la base, jamais du téléphone. */
async function pay(db: Admin, user: User, booking: string) {
  const payment = await call<Payment>(db, 'svc_payment_context', { p_booking: booking, p_user: user.id });
  if (payment.state === 'paid') throw new Refusal('already_paid');
  if (payment.state === 'closed') throw new Refusal('hold_expired');

  if (payment.payment_intent_id) {
    const existing = await stripe().paymentIntents.retrieve(payment.payment_intent_id);
    if (existing.status === 'succeeded') {
      await recordPayment(db, existing);
      throw new Refusal('already_paid');
    }
    return { client_secret: existing.client_secret };
  }

  const intent = await stripe().paymentIntents.create({
    amount: payment.total_cents,
    currency: 'eur',
    transfer_group: booking,
    description: `Zémi, colis de ${payment.kg} kg`,
    receipt_email: user.email,
    automatic_payment_methods: { enabled: true },
    metadata: { booking_id: booking },
  }, { idempotencyKey: `pay-${booking}` });
  await call(db, 'svc_attach_intent', { p_booking: booking, p_intent: intent.id });
  return { client_secret: intent.client_secret };
}

/** Après le paiement : n'attend pas le webhook, qui peut arriver plus tard. */
async function syncPayment(db: Admin, user: User, booking: string) {
  const payment = await call<Payment>(db, 'svc_payment_context', { p_booking: booking, p_user: user.id });
  if (payment.state === 'paid' || !payment.payment_intent_id) return { paid: payment.state === 'paid' };
  const intent = await stripe().paymentIntents.retrieve(payment.payment_intent_id);
  if (intent.status !== 'succeeded') return { paid: false };
  await recordPayment(db, intent);
  return { paid: true };
}

type Identity = { status: string; session_id: string | null };

async function verifyIdentity(db: Admin, user: User) {
  const identity = await call<Identity>(db, 'svc_identity_context', { p_user: user.id });
  if (identity.status === 'verified') return { status: 'verified' };

  // Une vérification interrompue reprend là où elle en était : elle n'est facturée qu'une fois.
  if (identity.session_id) {
    const session = await stripe().identity.verificationSessions.retrieve(identity.session_id);
    if (session.status === 'requires_input') return { status: 'requires_input', url: session.url };
    if (session.status !== 'canceled') return { status: await recordIdentity(db, session.id, user.id) };
  }

  const session = await stripe().identity.verificationSessions.create({
    type: 'document',
    options: { document: { require_matching_selfie: true, allowed_types: ['passport', 'id_card', 'driving_license'] } },
    metadata: { user_id: user.id },
    return_url: returnUrl('identity'),
  }, { idempotencyKey: `identity-${user.id}-${identity.session_id ?? 'first'}` });
  await call(db, 'svc_identity_started', { p_user: user.id, p_session: session.id });
  return { status: session.status, url: session.url };
}

async function syncIdentity(db: Admin, user: User) {
  const identity = await call<Identity>(db, 'svc_identity_context', { p_user: user.id });
  if (identity.status === 'verified' || !identity.session_id) return { status: identity.status };
  return { status: await recordIdentity(db, identity.session_id, user.id) };
}

type Payouts = { account_id: string | null; first_name: string; last_name: string };

/** Ouvre le formulaire de Stripe où le voyageur donne son compte bancaire. Zémi ne le voit jamais. */
async function setUpPayouts(db: Admin, user: User) {
  const payouts = await call<Payouts>(db, 'svc_payout_context', { p_user: user.id });
  let accountId = payouts.account_id;
  if (!accountId) {
    const account = await stripe().v2.core.accounts.create({
      contact_email: user.email,
      display_name: `${payouts.first_name} ${payouts.last_name}`,
      dashboard: 'express',
      identity: { country: 'fr', entity_type: 'individual' },
      configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } } },
      defaults: {
        currency: 'eur',
        locales: ['fr-FR'],
        responsibilities: { fees_collector: 'application', losses_collector: 'application' },
        profile: { product_description: 'Transport occasionnel de colis dans mes bagages, réservé sur Zémi.' },
      },
      metadata: { user_id: user.id },
    }, { idempotencyKey: `account-${user.id}` });
    accountId = account.id;
    await call(db, 'svc_set_payouts', { p_user: user.id, p_account: accountId, p_enabled: false });
  }
  const link = await stripe().v2.core.accountLinks.create({
    account: accountId,
    use_case: {
      type: 'account_onboarding',
      account_onboarding: {
        collection_options: { fields: 'eventually_due' },
        return_url: returnUrl('payouts'),
        refresh_url: returnUrl('payouts-expired'),
      },
    },
  });
  return { url: link.url };
}

async function syncPayouts(db: Admin, user: User) {
  const payouts = await call<Payouts>(db, 'svc_payout_context', { p_user: user.id });
  return { enabled: payouts.account_id !== null && await refreshPayouts(db, user.id, payouts.account_id) };
}

export default {
  fetch: withSupabase({ auth: 'user' }, (req, ctx) =>
    reply(async () => {
      const db = ctx.supabaseAdmin;
      const user = { id: ctx.userClaims!.id, email: ctx.userClaims!.email };
      const { action, booking_id } = await req.json().catch(() => ({}));
      const booking = () => {
        if (typeof booking_id !== 'string') throw new Refusal('bad_request', 400);
        return booking_id;
      };
      switch (action) {
        case 'pay': return await pay(db, user, booking());
        case 'pay-sync': return await syncPayment(db, user, booking());
        case 'identity': return await verifyIdentity(db, user);
        case 'identity-sync': return await syncIdentity(db, user);
        case 'payouts': return await setUpPayouts(db, user);
        case 'payouts-sync': return await syncPayouts(db, user);
        default: throw new Refusal('bad_request', 400);
      }
    })),
};
