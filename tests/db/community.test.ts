import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Db, World } from './database';

let db: Db;
let w: World;
let traveler: string, sender: string, admin: string;

beforeAll(async () => {
  db = await Db.create();
  w = new World(db);
  admin = await w.person('Admin');
  await db.sql('insert into private.admins values ($1)', [admin]);
});
beforeEach(async () => {
  traveler = await w.person('Rodrigue', { verified: true });
  sender = await w.person('Awa');
});

const open = async (who: string, trip: string, to: string | null = null) =>
  (await db.as(who, 'select public.open_conversation($1, $2) as id', [trip, to]))[0]!.id as string;
const send = (who: string, conversation: string, body: string) =>
  db.as(who, 'select public.send_message($1, $2)', [conversation, body]);

describe('messages', () => {
  it('restent entre les deux personnes', async () => {
    const trip = await w.trip(traveler);
    const c = await open(sender, trip);
    expect(await open(sender, trip)).toBe(c);
    await send(sender, c, 'Bonjour');
    await send(traveler, c, 'Bonjour Awa');
    const other = await w.person('Koffi');
    await expect(send(other, c, 'Coucou')).rejects.toThrow('conversation_not_found');
    expect(await db.as(other, 'select * from public.messages')).toEqual([]);
    expect(await db.as(traveler, 'select body from public.messages where conversation_id = $1 order by id', [c])).toEqual([
      { body: 'Bonjour' }, { body: 'Bonjour Awa' },
    ]);
    const [mine] = await db.as(sender, 'select * from public.my_conversations()');
    expect(mine).toMatchObject({ id: c, other_name: 'Rodrigue D.', last_body: 'Bonjour Awa', unread: 1 });
    await db.as(sender, 'select public.mark_read($1)', [c]);
    expect((await db.as(sender, 'select unread from public.my_conversations()'))[0]!.unread).toBe(0);
    expect(await db.as(admin, 'select * from public.messages')).toEqual([]);
  });

  it('n’autorisent pas le voyageur à écrire à une personne sans réservation', async () => {
    const trip = await w.trip(traveler);
    await expect(open(traveler, trip)).rejects.toThrow('own_trip');
    await expect(open(traveler, trip, sender)).rejects.toThrow('own_trip');
    await w.pay(await w.book(sender, trip));
    await open(traveler, trip, sender);
  });

  it('refusent le vide, le trop long et le bombardement', async () => {
    const c = await open(sender, await w.trip(traveler));
    await expect(send(sender, c, '   ')).rejects.toThrow('message_invalid');
    await expect(send(sender, c, 'a'.repeat(2001))).rejects.toThrow('message_invalid');
    for (let i = 0; i < 20; i++) await send(sender, c, `m${i}`);
    await expect(send(sender, c, 'encore')).rejects.toThrow('too_many_requests');
  });
});

describe('blocage et signalement', () => {
  it('coupe les messages, les annonces et les réservations dans les deux sens', async () => {
    const trip = await w.trip(traveler);
    const c = await open(sender, trip);
    await send(sender, c, 'Bonjour');
    await db.as(traveler, 'select public.block_user($1)', [sender]);
    await expect(send(sender, c, 'Allô ?')).rejects.toThrow('blocked');
    await expect(send(traveler, c, 'Non')).rejects.toThrow('blocked');
    await expect(w.book(sender, trip)).rejects.toThrow('trip_unavailable');
    const other = await w.trip(traveler);
    expect(await db.as(sender, 'select id from public.trips where id = $1', [other])).toEqual([]);
    expect(await db.as(traveler, 'select display_name from public.my_blocks()')).toEqual([{ display_name: 'Awa D.' }]);
    await db.as(traveler, 'select public.unblock_user($1)', [sender]);
    await send(sender, c, 'Merci');
  });

  it('ouvre la conversation signalée à l’administrateur seulement', async () => {
    const c = await open(sender, await w.trip(traveler));
    await send(traveler, c, 'Payez-moi en espèces');
    await db.as(sender, `select public.report_user($1, 'paiement_hors_app', 'Demande des espèces', null, $2)`, [traveler, c]);
    expect(await db.as(admin, 'select body from public.messages where conversation_id = $1', [c])).toHaveLength(1);
    const [r] = await db.as(admin, 'select id from public.reports where conversation_id = $1', [c]);
    await db.as(admin, 'select public.close_report($1)', [r!.id]);
    await expect(db.as(sender, `select public.report_user($1, 'autre')`, [sender])).rejects.toThrow('target_invalid');
    await expect(db.as(sender, `select public.report_user($1, 'impaye')`, [traveler])).rejects.toThrow('reason_required');
  });

  it('un compte suspendu ne peut plus rien faire', async () => {
    const trip = await w.trip(traveler);
    await db.as(admin, 'select public.suspend_user($1, true)', [traveler]);
    await expect(w.trip(traveler)).rejects.toThrow('account_suspended');
    await expect(w.book(sender, trip)).rejects.toThrow('trip_unavailable');
    expect((await db.as(traveler, 'select public.me() as me'))[0]!.me.suspended).toBe(true);
  });
});

describe('notes', () => {
  it('une seule par colis livré, par l’expéditeur', async () => {
    const { booking } = await w.inFlight(sender, traveler);
    const rate = (who: string, stars: number) => db.as(who, 'select public.rate_booking($1, $2, $3)', [booking, stars, 'Parfait']);
    await expect(rate(sender, 5)).rejects.toThrow('step_invalid');
    await db.as(traveler, 'select public.confirm_delivery($1, $2)', [booking, await w.code(booking)]);
    await expect(rate(traveler, 5)).rejects.toThrow('booking_not_found');
    await expect(rate(sender, 6)).rejects.toThrow('stars_invalid');
    await rate(sender, 4);
    await expect(rate(sender, 1)).rejects.toThrow('already_rated');
    const [p] = await db.as(null, 'select rating, rating_count from public.profiles where id = $1', [traveler]);
    expect(p).toMatchObject({ rating: '4.0', rating_count: 1 });
  });
});

describe('identité', () => {
  const result = (session: string, ok: boolean) =>
    db.service(`select public.svc_identity_result($1, $2, $3, 'AWA MARIE', 'DOSSOU')`, [sender, session, ok]);
  const me = async () => (await db.as(sender, 'select public.me() as me'))[0]!.me;

  it('reprend le nom de la pièce et le verrouille', async () => {
    await db.service(`select public.svc_identity_started($1, 'vs_1')`, [sender]);
    expect((await me()).identity_status).toBe('pending');
    await result('vs_autre', true);
    expect((await me()).identity_status).toBe('pending');
    await result('vs_1', true);
    expect(await me()).toMatchObject({ identity_status: 'verified', first_name: 'Awa Marie', display_name: 'Awa D.' });
    await result('vs_1', false); // message Stripe arrivé en retard
    expect((await me()).identity_status).toBe('verified');
    await db.as(sender, `select public.save_profile('Faux', 'Nom', '+33700000000')`);
    expect(await me()).toMatchObject({ first_name: 'Awa Marie', phone: '+33700000000', display_name: 'Awa D.' });
  });

  it('limite les vérifications payantes à trois', async () => {
    for (const s of ['vs_a', 'vs_b', 'vs_b', 'vs_c', 'vs_c']) {
      await db.service('select public.svc_identity_started($1, $2)', [sender, s]);
    }
    await expect(db.service(`select public.svc_identity_started($1, 'vs_d')`, [sender])).rejects.toThrow('identity_limit');
  });

  it('refuse un nom ou un téléphone invalide', async () => {
    await expect(db.as(sender, `select public.save_profile(' ', 'Dossou', '+33612345678')`)).rejects.toThrow('name_invalid');
    await expect(db.as(sender, `select public.save_profile('Awa', 'Dossou', '0612345678')`)).rejects.toThrow('phone_invalid');
  });
});

describe('suppression du compte', () => {
  const remove = (id: string) => db.service('select public.svc_delete_account($1)', [id]);

  it('attend la fin des colis et des paiements', async () => {
    const { booking } = await w.inFlight(sender, traveler);
    await expect(remove(sender)).rejects.toThrow('active_bookings');
    await db.as(traveler, 'select public.confirm_delivery($1, $2)', [booking, await w.code(booking)]);
    await expect(remove(traveler)).rejects.toThrow('payment_pending');
  });

  it('efface les données personnelles et garde les montants', async () => {
    const { booking, trip } = await w.inFlight(sender, traveler);
    const c = await open(sender, trip);
    await send(sender, c, 'Mon adresse est rue Oberkampf');
    await db.as(traveler, 'select public.confirm_delivery($1, $2)', [booking, await w.code(booking)]);
    await db.sql(`update public.money_jobs set status = 'done' where booking_id = $1`, [booking]);
    const held = await w.trip(traveler);
    const pending = await w.book(sender, held);
    await remove(sender);
    expect(await w.booking(booking)).toMatchObject({ recipient_phone: null, details: null, photo_paths: [], total_cents: 4200 });
    expect((await w.booking(pending)).status).toBe('cancelled');
    expect(await w.kgLeft(held)).toBe(10);
    expect(await db.sql('select body from public.messages where conversation_id = $1', [c])).toEqual([{ body: 'Message supprimé' }]);
    expect(await db.sql('select 1 from public.accounts where user_id = $1', [sender])).toEqual([]);
    expect(await db.sql('select 1 from private.photo_trash where path like $1', [`${sender}/%`])).toHaveLength(2);
    expect((await db.sql('select display_name from public.profiles where id = $1', [sender]))[0]!.display_name).toBe('Compte supprimé');
  });
});

describe('serveur', () => {
  it('est réveillé dès qu’il y a un travail, avec son mot de passe', async () => {
    await db.sql('delete from net.calls');
    await db.sql(`insert into vault.decrypted_secrets values ('zemi_worker_url', 'https://x/worker'), ('zemi_worker_secret', 'abc')`);
    const { booking } = await w.inFlight(sender, traveler);
    await db.as(traveler, 'select public.confirm_delivery($1, $2)', [booking, await w.code(booking)]);
    const calls = await db.sql('select url, headers from net.calls');
    expect(calls.length).toBeGreaterThan(0);
    expect(calls[0]).toMatchObject({ url: 'https://x/worker', headers: { 'x-worker-secret': 'abc' } });
  });

  it('une panne du réveil n’empêche pas une livraison', async () => {
    await db.sql(`alter function net.http_post(text, jsonb, jsonb, jsonb, int) rename to http_post_broken`);
    const { booking } = await w.inFlight(sender, traveler);
    const [r] = await db.as(traveler, 'select public.confirm_delivery($1, $2) as r', [booking, await w.code(booking)]);
    expect(r!.r.ok).toBe(true);
    await db.sql(`alter function net.http_post_broken(text, jsonb, jsonb, jsonb, int) rename to http_post`);
  });

  it('envoie chaque notification une fois et oublie les téléphones désinscrits', async () => {
    await db.sql('update public.notifications set sent_at = now()');
    await send(sender, await open(sender, await w.trip(traveler)), 'Bonjour');
    const [n] = await db.service('select * from public.svc_claim_pushes(50)');
    expect(n).toMatchObject({ title: 'Awa D.', body: 'Bonjour', tokens: [`ExponentPushToken[${traveler}]`] });
    expect(await db.service('select * from public.svc_claim_pushes(50)')).toEqual([]);
    await db.service('select public.svc_finish_pushes($1, $2)', [[n!.id], n!.tokens]);
    expect(await db.sql('select 1 from public.push_tokens where user_id = $1', [traveler])).toEqual([]);
  });

  it('efface photos et coordonnées 90 jours après la fin', async () => {
    const { booking } = await w.inFlight(sender, traveler);
    await db.as(traveler, 'select public.confirm_delivery($1, $2)', [booking, await w.code(booking)]);
    await db.sql(`update public.bookings set closed_at = now() - interval '91 days' where id = $1`, [booking]);
    const orphan = await w.photo(sender);
    await db.sql(`update storage.objects set created_at = now() - interval '2 days' where name = $1`, [orphan]);
    await db.sql('select private.hourly()');
    expect(await w.booking(booking)).toMatchObject({ recipient_name: 'Clarisse', recipient_phone: null, photo_paths: [] });
    const trash = (await db.service('select public.svc_photo_trash(100) as p')).map((r) => r.p);
    expect(trash).toContain(orphan);
    await db.service('select public.svc_photos_deleted($1)', [trash]);
    expect(await db.service('select public.svc_photo_trash(100)')).toEqual([]);
  });
});
