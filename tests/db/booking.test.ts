import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Db, World } from './database';

let db: Db;
let w: World;
let traveler: string, sender: string;

beforeAll(async () => {
  db = await Db.create();
  w = new World(db);
});
beforeEach(async () => {
  traveler = await w.person('Rodrigue', { verified: true });
  sender = await w.person('Awa');
});

describe('annonce', () => {
  const publish = (who: string, date: string, kg = 10, price = 800, place = 'Gare du Nord') =>
    db.as(who, `select public.publish_trip('PAR-COO', ${date}, $1, $2, $3, 'Haie Vive')`, [kg, price, place]);

  it('exige une identité vérifiée', async () => {
    await expect(publish(sender, 'private.today() + 3')).rejects.toThrow('identity_required');
  });

  it('refuse les dates, poids, prix et lieux hors limites', async () => {
    await expect(publish(traveler, 'private.today() - 1')).rejects.toThrow('date_invalid');
    await expect(publish(traveler, 'private.today() + 61')).rejects.toThrow('date_invalid');
    await expect(publish(traveler, 'null')).rejects.toThrow('date_invalid');
    await expect(publish(traveler, 'private.today()', 47)).rejects.toThrow('kg_invalid');
    await expect(publish(traveler, 'private.today()', 0)).rejects.toThrow('kg_invalid');
    await expect(publish(traveler, 'private.today()', 10, 1001)).rejects.toThrow('price_invalid');
    await expect(publish(traveler, 'private.today()', 10, 99)).rejects.toThrow('price_invalid');
    await expect(publish(traveler, 'private.today()', 10, 800, '  ')).rejects.toThrow('place_invalid');
  });

  it('limite à cinq annonces ouvertes', async () => {
    for (let i = 0; i < 5; i++) await w.trip(traveler);
    await expect(w.trip(traveler)).rejects.toThrow('too_many_trips');
  });

  it('refuse un trajet pas encore ouvert', async () => {
    await expect(
      db.as(traveler, `select public.publish_trip('PAR-DKR', private.today() + 3, 5, 800, 'Gare du Nord', 'Dakar')`),
    ).rejects.toThrow('route_unavailable');
  });
});

describe('réservation', () => {
  it('bloque les kilos et calcule 5 % de frais, 2 € minimum', async () => {
    const trip = await w.trip(traveler, { kg: 23, price: 800 });
    const small = await w.booking(await w.book(sender, trip, { kg: 2 }));
    expect(small).toMatchObject({ base_cents: 1600, fee_cents: 200, total_cents: 1800, status: 'pending_payment' });
    const five = await w.booking(await w.book(sender, trip, { kg: 5 }));
    expect(five).toMatchObject({ base_cents: 4000, fee_cents: 200, total_cents: 4200 });
    const ten = await w.booking(await w.book(sender, trip, { kg: 10 }));
    expect(ten).toMatchObject({ base_cents: 8000, fee_cents: 400, total_cents: 8400 });
    expect(await w.kgLeft(trip)).toBe(6);
  });

  it('refuse un montant différent de celui affiché', async () => {
    const trip = await w.trip(traveler);
    await expect(w.book(sender, trip, { kg: 5, total: 1 })).rejects.toThrow('price_changed');
    expect(await w.kgLeft(trip)).toBe(10);
  });

  it('refuse trop de kilos, son propre voyage et un voyage passé', async () => {
    const trip = await w.trip(traveler, { kg: 4 });
    await expect(w.book(sender, trip, { kg: 5 })).rejects.toThrow('not_enough_kg');
    await expect(w.book(sender, trip, { kg: 0, total: 200 })).rejects.toThrow('kg_invalid');
    await expect(w.book(sender, trip, { kg: -3, total: -2200 })).rejects.toThrow('kg_invalid');
    await expect(w.book(traveler, trip, { kg: 1 })).rejects.toThrow('own_trip');
    await w.departed(trip, 1);
    await expect(w.book(sender, trip, { kg: 1 })).rejects.toThrow('trip_unavailable');
  });

  it('exige la déclaration, un contenu autorisé, un vrai téléphone et une photo à soi', async () => {
    const trip = await w.trip(traveler);
    const photo = await w.photo(sender);
    const other = await w.photo(traveler);
    const book = (over: Partial<Record<'contents' | 'photos' | 'phone' | 'declared', unknown>>) => {
      const v = { contents: ['vetements'], photos: [photo], phone: '+2290155555555', declared: true, ...over };
      return db.as(sender, `select public.create_booking($1, 5, $2, null, $3, 'Clarisse', $4, $5, 4200)`, [
        trip, v.contents, v.photos, v.phone, v.declared,
      ]);
    };
    await expect(book({ declared: false })).rejects.toThrow('declaration_required');
    await expect(book({ declared: null })).rejects.toThrow('declaration_required');
    await expect(book({ contents: [] })).rejects.toThrow('contents_invalid');
    await expect(book({ contents: ['argent'] })).rejects.toThrow('contents_invalid');
    await expect(book({ phone: '0155555555' })).rejects.toThrow('phone_invalid');
    await expect(book({ photos: [] })).rejects.toThrow('photo_required');
    await expect(book({ photos: [other] })).rejects.toThrow('photo_required');
    await expect(book({ photos: [photo, photo] })).rejects.toThrow('photo_required');
    await expect(book({ photos: [`${sender}/absente.jpg`] })).rejects.toThrow('photo_required');
    await book({});
  });

  it('empêche de bloquer les kilos de tout le monde sans payer', async () => {
    const trip = await w.trip(traveler);
    for (let i = 0; i < 3; i++) await w.book(sender, trip, { kg: 1 });
    await expect(w.book(sender, trip, { kg: 1 })).rejects.toThrow('too_many_holds');
  });
});

describe('paiement', () => {
  const expire = (id: string, minutes: number) =>
    db.sql(`update public.bookings set hold_expires_at = now() - make_interval(mins => $2) where id = $1`, [id, minutes]);

  const state = async (id: string) =>
    (await db.service('select public.svc_payment_context($1, $2) as c', [id, sender]))[0]!.c.state;

  it('rend les kilos quand personne ne paie', async () => {
    const trip = await w.trip(traveler);
    const id = await w.book(sender, trip);
    expect(await w.kgLeft(trip)).toBe(5);
    expect(await state(id)).toBe('payable');
    await expire(id, 1);
    expect(await state(id)).toBe('closed');
    await db.sql('select private.every_minute()');
    expect((await w.booking(id)).status).toBe('expired');
    expect(await w.kgLeft(trip)).toBe(10);
  });

  it('laisse cinq minutes de plus à un paiement déjà ouvert', async () => {
    const trip = await w.trip(traveler);
    const id = await w.book(sender, trip);
    await db.service('select public.svc_attach_intent($1, $2)', [id, `pi_${id}`]);
    await expire(id, 3);
    await db.sql('select private.expire_holds()');
    expect((await w.booking(id)).status).toBe('pending_payment');
    await expire(id, 6);
    await db.sql('select private.expire_holds()');
    expect((await w.booking(id)).status).toBe('expired');
  });

  it('ignore un message Stripe reçu deux fois', async () => {
    const trip = await w.trip(traveler);
    const id = await w.book(sender, trip);
    expect(await w.pay(id)).toBe('paid');
    const again = await db.service('select public.svc_payment_succeeded($1, $2, 4200) as r', [`pi_${id}`, `ch_${id}`]);
    expect(again[0]!.r).toBe('already_done');
    expect(await state(id)).toBe('paid');
    expect(await w.kgLeft(trip)).toBe(5);
    expect(await db.sql(`select 1 from public.booking_events where booking_id = $1 and kind = 'paid'`, [id])).toHaveLength(1);
  });

  it('refuse un montant qui ne correspond pas', async () => {
    const id = await w.book(sender, await w.trip(traveler));
    await db.service('select public.svc_attach_intent($1, $2)', [id, `pi_${id}`]);
    await expect(
      db.service('select public.svc_payment_succeeded($1, $2, 100)', [`pi_${id}`, 'ch']),
    ).rejects.toThrow('amount_mismatch');
  });

  it('payé en retard : reprend les kilos s’ils sont libres', async () => {
    const trip = await w.trip(traveler);
    const id = await w.book(sender, trip);
    await db.service('select public.svc_attach_intent($1, $2)', [id, `pi_${id}`]);
    await expire(id, 10);
    await db.sql('select private.expire_holds()');
    expect(await w.pay(id)).toBe('paid');
    expect(await w.kgLeft(trip)).toBe(5);
    expect(await w.booking(id)).toMatchObject({ status: 'paid', closed_at: null });
  });

  it('payé en retard : rembourse tout si les kilos sont pris, sans rien montrer au voyageur', async () => {
    const trip = await w.trip(traveler, { kg: 5 });
    const id = await w.book(sender, trip, { kg: 5 });
    await db.service('select public.svc_attach_intent($1, $2)', [id, `pi_${id}`]);
    await expire(id, 10);
    const other = await w.person('Koffi');
    const second = await w.book(other, trip, { kg: 5 }); // libère d'abord la réservation expirée
    expect(await w.pay(id)).toBe('refunded');
    expect(await w.job(id)).toMatchObject({ kind: 'refund', amount_cents: 4200 });
    expect(await w.pay(second)).toBe('paid');
    expect(await w.kgLeft(trip)).toBe(0);
    expect(await db.as(traveler, 'select id from public.bookings')).toEqual([{ id: second }]);
  });

  it('rembourse un paiement qui aboutit après une annulation', async () => {
    const trip = await w.trip(traveler);
    const id = await w.book(sender, trip);
    await db.service('select public.svc_attach_intent($1, $2)', [id, `pi_${id}`]);
    await db.as(sender, 'select public.cancel_booking($1)', [id]);
    expect(await w.job(id)).toBeUndefined();
    expect(await w.pay(id)).toBe('refunded');
    expect(await w.job(id)).toMatchObject({ kind: 'refund', amount_cents: 4200 });
    expect(await w.kgLeft(trip)).toBe(10);
  });

  it('ne laisse pas payer la réservation d’un autre', async () => {
    const id = await w.book(sender, await w.trip(traveler));
    await expect(
      db.service('select public.svc_payment_context($1, $2)', [id, traveler]),
    ).rejects.toThrow('booking_not_found');
  });
});
