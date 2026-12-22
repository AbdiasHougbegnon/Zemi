import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Db, World } from './database';

let db: Db;
let w: World;
let traveler: string, sender: string, admin: string;

const confirm = async (id: string, code: string, who = traveler) =>
  (await db.as(who, 'select public.confirm_delivery($1, $2) as r', [id, code]))[0]!.r;
const wrong = (code: string) => (code === '0000' ? '1111' : '0000');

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

describe('étapes', () => {
  it('suit l’ordre et prévient l’expéditeur à chaque étape', async () => {
    const trip = await w.trip(traveler);
    const id = await w.book(sender, trip);
    await expect(db.as(traveler, 'select public.accept_parcel($1)', [id])).rejects.toThrow('booking_not_found');
    await w.pay(id);
    await expect(db.as(sender, 'select public.accept_parcel($1)', [id])).rejects.toThrow('booking_not_found');
    await db.as(traveler, 'select public.accept_parcel($1)', [id]);
    await expect(db.as(traveler, `select public.advance_trip($1, 'in_transit')`, [trip])).rejects.toThrow('too_early');
    await w.departed(trip);
    await expect(db.as(traveler, `select public.advance_trip($1, 'arrived')`, [trip])).rejects.toThrow('step_invalid');
    await expect(db.as(sender, `select public.advance_trip($1, 'in_transit')`, [trip])).rejects.toThrow('trip_unavailable');
    await expect(db.as(traveler, `select public.advance_trip($1, 'delivered')`, [trip])).rejects.toThrow('step_invalid');
    await db.as(traveler, `select public.advance_trip($1, 'in_transit')`, [trip]);
    await db.as(traveler, `select public.advance_trip($1, 'arrived')`, [trip]);
    expect(await confirm(id, await w.code(id))).toEqual({ ok: true, attempts_left: 0 });
    const titles = await db.sql('select title from public.notifications where user_id = $1 order by id', [sender]);
    expect(titles.map((t) => t.title)).toEqual(['Colis confié au voyageur', 'Vol parti', 'Arrivé à Cotonou', 'Colis remis']);
  });

  it('ferme l’annonce au départ et laisse de côté les colis non remis', async () => {
    const trip = await w.trip(traveler);
    const taken = await w.book(sender, trip, { kg: 2 });
    const left = await w.book(sender, trip, { kg: 2 });
    await w.pay(taken);
    await w.pay(left);
    await db.as(traveler, 'select public.accept_parcel($1)', [taken]);
    await w.departed(trip);
    const [r] = await db.as(traveler, `select public.advance_trip($1, 'in_transit') as n`, [trip]);
    expect(r!.n).toBe(1);
    expect((await w.booking(left)).status).toBe('paid');
    expect((await db.sql('select status from public.trips where id = $1', [trip]))[0]!.status).toBe('closed');
  });
});

describe('code de livraison', () => {
  it('programme le paiement du voyageur une seule fois', async () => {
    const { booking } = await w.inFlight(sender, traveler);
    const code = await w.code(booking);
    await confirm(booking, code);
    await confirm(booking, code);
    expect(await w.job(booking)).toMatchObject({ kind: 'transfer', amount_cents: 4000, status: 'pending' });
    expect((await db.sql('select deliveries from public.profiles where id = $1', [traveler]))[0]!.deliveries).toBe(1);
  });

  it('compte les essais et se bloque au cinquième, même avec le bon code ensuite', async () => {
    const { booking } = await w.inFlight(sender, traveler);
    const code = await w.code(booking);
    for (const left of [4, 3, 2, 1, 0]) {
      expect(await confirm(booking, wrong(code))).toEqual({ ok: false, attempts_left: left });
    }
    expect(await confirm(booking, code)).toEqual({ ok: false, attempts_left: 0 });
    expect(await w.job(booking)).toBeUndefined();
    await expect(db.as(traveler, 'select public.renew_code($1)', [booking])).rejects.toThrow('booking_not_found');
    await db.as(sender, 'select public.renew_code($1)', [booking]);
    expect(await confirm(booking, await w.code(booking))).toEqual({ ok: true, attempts_left: 0 });
  });

  it('ne s’utilise pas avant le départ, ni par quelqu’un d’autre', async () => {
    const trip = await w.trip(traveler);
    const id = await w.book(sender, trip);
    await w.pay(id);
    await db.as(traveler, 'select public.accept_parcel($1)', [id]);
    await expect(confirm(id, await w.code(id))).rejects.toThrow('step_invalid');
    await expect(confirm(id, await w.code(id), sender)).rejects.toThrow('booking_not_found');
  });

  it('tire des codes variés', async () => {
    const codes = await db.sql('select private.new_code() as c from generate_series(1, 500)');
    expect(codes.every((c) => /^\d{4}$/.test(c.c))).toBe(true);
    expect(new Set(codes.map((c) => c.c)).size).toBeGreaterThan(450);
  });
});

describe('annulations', () => {
  it('par l’expéditeur : rend les kilos et garde les frais de service', async () => {
    const trip = await w.trip(traveler);
    const id = await w.book(sender, trip);
    await w.pay(id);
    await db.as(sender, 'select public.cancel_booking($1)', [id]);
    expect(await w.job(id)).toMatchObject({ kind: 'refund', amount_cents: 4000 });
    expect(await w.booking(id)).toMatchObject({ status: 'cancelled', cancel_reason: 'sender', refund_cents: 4000 });
    expect(await w.kgLeft(trip)).toBe(10);
  });

  it('par le voyageur : rembourse tout, frais compris', async () => {
    const id = await w.book(sender, await w.trip(traveler));
    await w.pay(id);
    await db.as(traveler, 'select public.cancel_booking($1, $2)', [id, 'Contient des médicaments']);
    expect(await w.job(id)).toMatchObject({ kind: 'refund', amount_cents: 4200 });
  });

  it('impossible une fois le colis confié', async () => {
    const { booking, trip } = await w.inFlight(sender, traveler);
    await expect(db.as(sender, 'select public.cancel_booking($1)', [booking])).rejects.toThrow('step_invalid');
    await expect(db.as(traveler, 'select public.cancel_booking($1)', [booking])).rejects.toThrow('step_invalid');
    await expect(db.as(traveler, 'select public.cancel_trip($1)', [trip])).rejects.toThrow('trip_in_progress');
  });

  it('du voyage : rembourse chaque colis payé et libère les autres', async () => {
    const trip = await w.trip(traveler);
    const paid = await w.book(sender, trip, { kg: 2 });
    const held = await w.book(sender, trip, { kg: 2 });
    await w.pay(paid);
    await db.as(traveler, 'select public.cancel_trip($1)', [trip]);
    expect(await w.job(paid)).toMatchObject({ kind: 'refund', amount_cents: 1800 });
    expect(await w.job(held)).toBeUndefined();
    expect((await w.booking(held)).status).toBe('cancelled');
    expect(await w.kgLeft(trip)).toBe(10);
  });

  it('automatique si l’avion part sans le colis', async () => {
    const trip = await w.trip(traveler);
    const id = await w.book(sender, trip);
    await w.pay(id);
    await w.departed(trip, 0);
    await db.sql('select private.daily()');
    await db.sql('select private.daily()');
    const reminders = await db.sql(`select 1 from public.notifications where user_id = $1 and title like 'Avez-vous%'`, [traveler]);
    expect(reminders).toHaveLength(1);
    await w.departed(trip, 1);
    await db.sql('select private.hourly()');
    expect((await w.booking(id)).status).toBe('paid');
    await w.departed(trip, 2);
    await db.sql('select private.hourly()');
    await db.sql('select private.hourly()');
    expect(await w.booking(id)).toMatchObject({ status: 'cancelled', cancel_reason: 'not_handed_over' });
    expect(await w.job(id)).toMatchObject({ kind: 'refund', amount_cents: 4200 });
  });
});

describe('litiges', () => {
  it('bloquent la livraison jusqu’à la décision de l’administrateur', async () => {
    const { booking } = await w.inFlight(sender, traveler);
    await db.as(sender, 'select public.open_dispute($1, $2)', [booking, 'Le voyageur ne répond plus']);
    await expect(confirm(booking, await w.code(booking))).rejects.toThrow('step_invalid');
    await db.as(admin, `select public.resolve_dispute($1, 'refund', 'Colis perdu')`, [booking]);
    expect(await w.job(booking)).toMatchObject({ kind: 'refund', amount_cents: 4200 });
    await expect(db.as(admin, `select public.resolve_dispute($1, 'pay', 'Erreur')`, [booking])).rejects.toThrow('step_invalid');
  });

  it('peuvent payer le voyageur ou reprendre le trajet là où il en était', async () => {
    const a = await w.inFlight(sender, traveler, { kg: 2 });
    await db.as(traveler, 'select public.open_dispute($1, $2)', [a.booking, 'Destinataire injoignable']);
    await db.as(admin, `select public.resolve_dispute($1, 'resume', 'Contact repris')`, [a.booking]);
    expect((await w.booking(a.booking)).status).toBe('in_transit');
    await db.as(traveler, 'select public.open_dispute($1, $2)', [a.booking, 'Destinataire injoignable']);
    await db.as(admin, `select public.resolve_dispute($1, 'pay', 'Preuve de remise reçue')`, [a.booking]);
    expect(await w.job(a.booking)).toMatchObject({ kind: 'transfer', amount_cents: 1600 });
  });

  it('s’ouvrent seuls si la livraison n’est jamais confirmée', async () => {
    const { booking, trip } = await w.inFlight(sender, traveler);
    await w.departed(trip, 14);
    await db.sql('select private.hourly()');
    expect((await w.booking(booking)).status).toBe('in_transit');
    await w.departed(trip, 15);
    await db.sql('select private.hourly()');
    expect(await w.booking(booking)).toMatchObject({ status: 'disputed', disputed_from: 'in_transit' });
  });

  it('refusent un inconnu et un motif vide', async () => {
    const { booking } = await w.inFlight(sender, traveler);
    const other = await w.person('Koffi');
    await expect(db.as(other, 'select public.open_dispute($1, $2)', [booking, 'Je veux voir'])).rejects.toThrow('booking_not_found');
    await expect(db.as(sender, 'select public.open_dispute($1, $2)', [booking, '  '])).rejects.toThrow('reason_required');
  });

  it('gèlent un colis dont le paiement est contesté par la banque', async () => {
    const { booking } = await w.inFlight(sender, traveler);
    await db.service('select public.svc_chargeback($1)', [`pi_${booking}`]);
    await db.service('select public.svc_chargeback($1)', [`pi_${booking}`]);
    expect((await w.booking(booking)).status).toBe('disputed');
    expect(await db.sql(`select 1 from public.reports where booking_id = $1`, [booking])).toHaveLength(1);

    const second = await w.inFlight(sender, traveler);
    await confirm(second.booking, await w.code(second.booking));
    await db.service('select public.svc_chargeback($1)', [`pi_${second.booking}`]);
    expect(await w.job(second.booking)).toMatchObject({ status: 'failed' });
  });
});

describe('argent', () => {
  it('ne prévoit jamais à la fois un virement et un remboursement', async () => {
    const both = await db.sql(`select booking_id from public.money_jobs group by booking_id having count(*) > 1`);
    expect(both).toEqual([]);
    const wrongAmount = await db.sql(`
      select j.id from public.money_jobs j join public.bookings b on b.id = j.booking_id
      where (j.kind = 'transfer' and (j.amount_cents <> b.base_cents or b.status <> 'delivered'))
         or (j.kind = 'refund' and (j.amount_cents not in (b.base_cents, b.total_cents) or b.status <> 'cancelled'))`);
    expect(wrongAmount).toEqual([]);
  });

  it('attend le compte bancaire du voyageur, puis part tout de suite', async () => {
    const { booking } = await w.inFlight(sender, traveler);
    await confirm(booking, await w.code(booking));
    const claim = async () => (await db.service('select * from public.svc_claim_money(100)')).filter((j) => j.booking_id === booking);
    const [job] = await claim();
    expect(job).toMatchObject({ kind: 'transfer', amount_cents: 4000, payouts_enabled: false, account_id: null, attempts: 1 });
    expect(await claim()).toHaveLength(0); // réservée : aucun autre serveur ne peut la prendre
    await db.service(`select public.svc_finish_money($1, 'waiting')`, [job!.id]);
    expect(await claim()).toHaveLength(0);
    await db.service(`select public.svc_set_payouts($1, 'acct_1', true)`, [traveler]);
    const [ready] = await claim();
    expect(ready).toMatchObject({ payouts_enabled: true, account_id: 'acct_1', attempts: 1 });
    await db.service(`select public.svc_finish_money($1, 'done', 'tr_1')`, [ready!.id]);
    expect(await w.job(booking)).toMatchObject({ status: 'done', stripe_ref: 'tr_1' });
    const titles = await db.sql('select title from public.notifications where user_id = $1 order by id', [traveler]);
    expect(titles.map((t) => t.title)).toEqual(['Nouveau colis réservé', 'Ajoutez votre compte bancaire', 'Paiement envoyé']);
  });

  it('réessaie, puis prévient l’administrateur après huit échecs', async () => {
    const { booking } = await w.inFlight(sender, traveler);
    await confirm(booking, await w.code(booking));
    for (let i = 0; i < 8; i++) {
      await db.sql('update public.money_jobs set run_after = now() where booking_id = $1', [booking]);
      const job = (await db.service('select * from public.svc_claim_money(100)')).find((j) => j.booking_id === booking);
      expect(job!.attempts).toBe(i + 1);
      await db.service(`select public.svc_finish_money($1, 'error', null, 'panne')`, [job!.id]);
    }
    const failed = await w.job(booking);
    expect(failed).toMatchObject({ status: 'failed', last_error: 'panne' });
    await db.as(admin, 'select public.retry_money($1)', [failed!.id]);
    expect(await w.job(booking)).toMatchObject({ status: 'pending', last_error: null });
  });
});
