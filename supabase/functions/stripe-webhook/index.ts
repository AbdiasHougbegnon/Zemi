// Messages envoyés par Stripe. Ils peuvent arriver en double ou en retard : la base le supporte.
import { type Admin, call, reply, secret, withSupabase } from '../_shared/server.ts';
import { recordIdentity, recordPayment, Stripe, stripe } from '../_shared/stripe.ts';

const idOf = (ref: string | { id: string } | null) => (typeof ref === 'string' ? ref : ref?.id ?? null);

async function handle(db: Admin, event: Stripe.Event) {
  switch (event.type) {
    case 'payment_intent.succeeded':
      return { result: await recordPayment(db, event.data.object) };
    case 'charge.dispute.created': {
      const intent = idOf(event.data.object.payment_intent);
      if (intent) await call(db, 'svc_chargeback', { p_intent: intent });
      return;
    }
    case 'identity.verification_session.verified':
    case 'identity.verification_session.requires_input': {
      const session = event.data.object;
      if (session.metadata.user_id) await recordIdentity(db, session.id, session.metadata.user_id);
      return;
    }
  }
}

export default {
  fetch: withSupabase({ auth: 'none', cors: 'disabled' }, async (req, ctx) => {
    let event: Stripe.Event;
    try {
      event = await stripe().webhooks.constructEventAsync(
        await req.text(),
        req.headers.get('stripe-signature') ?? '',
        secret('STRIPE_WEBHOOK_SECRET'),
        undefined,
        Stripe.createSubtleCryptoProvider(),
      );
    } catch (error) {
      console.error('Signature Stripe refusée', error instanceof Error ? error.message : error);
      return Response.json({ error: 'bad_signature' }, { status: 400 });
    }
    return await reply(() => handle(ctx.supabaseAdmin, event));
  }),
};
