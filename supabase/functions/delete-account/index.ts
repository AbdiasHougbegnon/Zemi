// Suppression du compte, exigée par Apple, Google et le RGPD. Peut être relancée sans risque.
import { call, Refusal, reply, withSupabase } from '../_shared/server.ts';
import { stripe } from '../_shared/stripe.ts';

export default {
  fetch: withSupabase({ auth: 'user' }, (_req, ctx) =>
    reply(async () => {
      const db = ctx.supabaseAdmin;
      const user = ctx.userClaims!.id;
      const identity = await call<{ session_id: string | null }>(db, 'svc_identity_context', { p_user: user })
        .catch((error) => {
          if (error instanceof Refusal && error.code === 'profile_required') return { session_id: null };
          throw error;
        });
      await call(db, 'svc_delete_account', { p_user: user });
      if (identity.session_id) {
        // Efface aussi la pièce d'identité et le selfie chez Stripe.
        await stripe().identity.verificationSessions.redact(identity.session_id)
          .catch((error) => console.error(`Identité à effacer dans Stripe : ${identity.session_id}`, error.message));
      }
      const { error } = await db.auth.admin.deleteUser(user);
      if (error && error.code !== 'user_not_found') throw error;
    })),
};
