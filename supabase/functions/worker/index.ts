// Travail de fond, réveillé par la base : virements, remboursements, notifications, photos à effacer.
import { timingSafeEqual } from 'node:crypto';
import { type Admin, call, reply, secret, withSupabase } from '../_shared/server.ts';
import { refreshPayouts, stripe } from '../_shared/stripe.ts';

type MoneyJob = {
  id: number;
  booking_id: string;
  kind: 'transfer' | 'refund';
  amount_cents: number;
  attempts: number;
  payment_intent_id: string;
  charge_id: string;
  traveler_id: string;
  account_id: string | null;
  payouts_enabled: boolean;
};

/** Envoie l'argent et renvoie la référence Stripe, ou null si le voyageur n'a pas encore de compte. */
async function send(db: Admin, job: MoneyJob): Promise<string | null> {
  const options = { idempotencyKey: `${job.kind}-${job.id}-${job.attempts}` };

  if (job.kind === 'refund') {
    // Un essai précédent a pu aboutir sans que la réponse nous parvienne : on regarde avant de refaire.
    const done = await stripe().refunds.list({ payment_intent: job.payment_intent_id, limit: 10 });
    const existing = done.data.find((r) => r.status !== 'failed' && r.status !== 'canceled');
    if (existing) return existing.id;
    const refund = await stripe().refunds.create({
      payment_intent: job.payment_intent_id,
      amount: job.amount_cents,
      metadata: { booking_id: job.booking_id },
    }, options);
    return refund.id;
  }

  if (!job.account_id) return null;
  if (!job.payouts_enabled && !(await refreshPayouts(db, job.traveler_id, job.account_id))) return null;
  const done = await stripe().transfers.list({ transfer_group: job.booking_id, limit: 10 });
  const existing = done.data.find((t) => !t.reversed);
  if (existing) return existing.id;
  const transfer = await stripe().transfers.create({
    amount: job.amount_cents,
    currency: 'eur',
    destination: job.account_id,
    source_transaction: job.charge_id, // l'argent de ce client, pas celui d'un autre
    transfer_group: job.booking_id,
    metadata: { booking_id: job.booking_id },
  }, options);
  return transfer.id;
}

async function moveMoney(db: Admin): Promise<number> {
  const jobs = await call<MoneyJob[]>(db, 'svc_claim_money');
  for (const job of jobs) {
    try {
      const ref = await send(db, job);
      await call(db, 'svc_finish_money', { p_job: job.id, p_result: ref ? 'done' : 'waiting', p_ref: ref });
    } catch (error) {
      console.error(`Colis ${job.booking_id}, ${job.kind}`, error);
      const message = error instanceof Error ? error.message : String(error);
      await call(db, 'svc_finish_money', { p_job: job.id, p_result: 'error', p_error: message });
    }
  }
  return jobs.length;
}

type Push = { id: number; title: string; body: string; url: string; tokens: string[] };
type Ticket = { status: 'ok' | 'error'; details?: { error?: string } };

async function sendPushes(db: Admin): Promise<number> {
  const pushes = await call<Push[]>(db, 'svc_claim_pushes');
  const messages = pushes.flatMap((push) =>
    push.tokens.map((to) => ({
      to, title: push.title, body: push.body, data: { url: push.url }, sound: 'default', channelId: 'colis', priority: 'high',
    }))
  );
  const dead: string[] = [];
  for (let i = 0; i < messages.length; i += 100) {
    const batch = messages.slice(i, i + 100);
    const token = Deno.env.get('EXPO_ACCESS_TOKEN');
    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      body: JSON.stringify(batch),
    });
    if (!response.ok) throw new Error(`Expo a répondu ${response.status}`);
    const { data } = await response.json() as { data: Ticket[] };
    data.forEach((ticket, j) => {
      if (ticket.details?.error === 'DeviceNotRegistered') dead.push(batch[j]!.to);
    });
  }
  if (pushes.length) {
    await call(db, 'svc_finish_pushes', { p_sent: pushes.map((push) => push.id), p_dead_tokens: dead });
  }
  return pushes.length;
}

async function erasePhotos(db: Admin): Promise<number> {
  const paths = await call<string[]>(db, 'svc_photo_trash');
  if (paths.length) {
    const { error } = await db.storage.from('parcel-photos').remove(paths);
    if (error) throw error;
    await call(db, 'svc_photos_deleted', { p_paths: paths });
  }
  return paths.length;
}

function allowed(req: Request): boolean {
  const given = new TextEncoder().encode(req.headers.get('x-worker-secret') ?? '');
  const expected = new TextEncoder().encode(secret('WORKER_SECRET'));
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export default {
  fetch: withSupabase({ auth: 'none', cors: 'disabled' }, async (req, ctx) => {
    if (!allowed(req)) return Response.json({ error: 'forbidden' }, { status: 403 });
    return await reply(async () => {
      const db = ctx.supabaseAdmin;
      // Indépendants : une panne des notifications ne doit pas retenir l'argent.
      const [money, pushes, photos] = await Promise.allSettled([moveMoney(db), sendPushes(db), erasePhotos(db)]);
      for (const part of [money, pushes, photos]) if (part.status === 'rejected') console.error(part.reason);
      const count = (part: PromiseSettledResult<number>) => (part.status === 'fulfilled' ? part.value : null);
      return { money: count(money), pushes: count(pushes), photos: count(photos) };
    });
  }),
};
