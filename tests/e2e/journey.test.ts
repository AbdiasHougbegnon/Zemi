import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFailed } from 'vitest';
import { createLiveApi } from '@/api/live';
import type { Api, NewBooking } from '@/api/types';
import { addDays, today } from '@/domain/dates';
import { Backend, EMAIL_CODE, PUBLISHABLE_KEY } from './backend';

/** Les vrais appels de l'application, contre une vraie base et les vraies fonctions du serveur. */
let backend: Backend;
beforeAll(async () => { backend = await new Backend().start(); });
afterAll(() => backend?.stop());
beforeEach(() => {
  backend.logs.length = 0;
  onTestFailed(() => console.log('Journal du serveur :\n' + backend.logs.join('')));
});

let people = 0;
async function signUp(first: string): Promise<{ api: Api; id: string; email: string }> {
  const db = createClient(backend.url, PUBLISHABLE_KEY, { auth: { persistSession: false, storageKey: `essai-${++people}` } });
  const api = createLiveApi(db, async (uri) => new TextEncoder().encode(uri).buffer as ArrayBuffer);
  const email = `${first.toLowerCase()}${people}@example.com`;
  await api.requestCode(email);
  await api.signIn(email, EMAIL_CODE);
  await api.saveProfile(first, 'Dossou', '+33612345678');
  return { api, id: (await api.me())!.id, email };
}

const visit = async (url: string) => { await fetch(url, { redirect: 'manual' }); };
async function traveler() {
  const person = await signUp('Rodrigue');
  await person.api.verifyIdentity(visit);
  return person;
}
const publish = (api: Api, kg = 10) => api.publishTrip({
  route_id: 'PAR-COO', departure_date: addDays(today(), 2), kg, price_cents: 800,
  pickup_place: 'Gare du Nord', dropoff_place: 'Haie Vive',
});
async function book(api: Api, trip_id: string, over: Partial<NewBooking> = {}) {
  return api.createBooking({
    trip_id, kg: 5, contents: ['vetements'], details: '3 robes', photo_paths: [await api.uploadPhoto('photo')],
    recipient_name: 'Clarisse', recipient_phone: '+2290155555555', declared: true, expected_total_cents: 4200, ...over,
  });
}
/** La personne valide sa carte dans la fenêtre Stripe. */
const card = async (secret: string) => { backend.stripe.charge(secret.split('_secret')[0]!); return true; };
const departToday = (trip: string) => backend.sql(`update public.trips set departure_date = private.today() where id = '${trip}'`);
const job = async (booking: string) =>
  JSON.parse((await backend.sql(`select row_to_json(j) from public.money_jobs j where booking_id = '${booking}'`)) || 'null');
const hurry = () => backend.sql('update public.money_jobs set run_after = now()');

async function deliver(t: Api, trip: string, booking: string, code: string) {
  await t.acceptParcel(booking);
  await departToday(trip);
  await t.advanceTrip(trip, 'in_transit');
  await t.advanceTrip(trip, 'arrived');
  return t.confirmDelivery(booking, code);
}

describe('un envoi complet', () => {
  it('de l’inscription au virement', async () => {
    const [t, s] = await Promise.all([traveler(), signUp('Awa')]);
    expect(await t.api.me()).toMatchObject({ identity_status: 'verified', display_name: 'Rodrigue H.', last_name: 'Hounsou' });
    const trip = await publish(t.api);

    const found = await s.api.searchTrips('PAR-COO', 5, today(), addDays(today(), 60));
    expect(found.find((x) => x.id === trip)).toMatchObject({ price_cents: 800, traveler: { display_name: 'Rodrigue H.' }, route: { destination: 'Cotonou' } });
    const id = await book(s.api, trip);
    expect(await t.api.tripParcels(trip)).toEqual([]); // rien à voir tant que ce n'est pas payé
    expect(await s.api.payBooking(id, async () => false)).toBe(false); // renonce, puis revient
    expect((await s.api.booking(id))!.status).toBe('pending_payment');
    expect(await s.api.payBooking(id, card)).toBe(true);
    await expect(s.api.payBooking(id, card)).rejects.toThrow('already_paid');

    const paid = (await s.api.booking(id))!;
    expect(paid).toMatchObject({ status: 'paid', total_cents: 4200 });
    expect(paid.code).toMatch(/^\d{4}$/);
    const seen = (await t.api.booking(id))!;
    expect(seen).toMatchObject({ code: null, sender: { display_name: 'Awa D.' }, recipient_phone: '+2290155555555' });
    const [photo] = await t.api.photoUrls(seen.photo_paths);
    expect((await fetch(photo!)).status).toBe(200);

    expect(await deliver(t.api, trip, id, paid.code!)).toEqual({ ok: true, attempts_left: 0 });
    await backend.worker();
    expect(backend.stripe.transfers.filter((x) => x.transfer_group === id)).toEqual([]); // pas encore de compte bancaire
    expect((await job(id)).status).toBe('waiting');
    await t.api.setUpPayouts(visit);
    expect((await t.api.me())!.payouts_enabled).toBe(true);
    await backend.worker();
    expect(backend.stripe.transfers.filter((x) => x.transfer_group === id)).toMatchObject([
      { amount: 4000, source_transaction: backend.stripe.intents.get((await job(id) && [...backend.stripe.intents.values()].find((i) => i.transfer_group === id)!.id))!.latest_charge },
    ]);
    expect((await job(id)).status).toBe('done');

    await s.api.rate(id, 5, 'Parfait');
    expect(await s.api.reviews(t.id)).toMatchObject([{ stars: 5, comment: 'Parfait' }]);
    expect((await s.api.trip(trip))!.traveler).toMatchObject({ rating: 5, rating_count: 1, deliveries: 1 });
  });

  it('annulé par l’expéditeur : 40 € rendus sur 42 €', async () => {
    const [t, s] = await Promise.all([traveler(), signUp('Awa')]);
    const trip = await publish(t.api);
    const id = await book(s.api, trip);
    await s.api.payBooking(id, card);
    await s.api.cancelBooking(id);
    await Promise.all([backend.worker(), backend.worker(), backend.worker()]);
    const intent = [...backend.stripe.intents.values()].find((i) => i.transfer_group === id)!;
    expect(backend.stripe.refunds.filter((r) => r.payment_intent === intent.id)).toMatchObject([{ amount: 4000 }]);
    expect((await s.api.trip(trip))!.kg_left).toBe(10);
  });
});

describe('quand plusieurs choses arrivent en même temps', () => {
  it('les derniers kilos ne sont vendus qu’une fois', async () => {
    const t = await traveler();
    const trip = await publish(t.api, 5);
    const crowd = await Promise.all(Array.from({ length: 8 }, () => signUp('Koffi')));
    const results = await Promise.allSettled(crowd.map((s) => book(s.api, trip)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const refused = results.filter((r) => r.status === 'rejected').map((r) => (r as PromiseRejectedResult).reason.code);
    expect(new Set(refused)).toEqual(new Set(['not_enough_kg']));
    expect((await t.api.trip(trip))!.kg_left).toBe(0);
  });

  it('vingt essais de code simultanés n’en font pas plus de cinq', async () => {
    const [t, s] = await Promise.all([traveler(), signUp('Awa')]);
    const trip = await publish(t.api);
    const id = await book(s.api, trip);
    await s.api.payBooking(id, card);
    const code = (await s.api.booking(id))!.code!;
    await deliver(t.api, trip, id, code === '0000' ? '1111' : '0000');
    const guesses = Array.from({ length: 19 }, (_, i) => String(i).padStart(4, '9')).filter((g) => g !== code);
    await Promise.all(guesses.map((g) => t.api.confirmDelivery(id, g)));
    expect(await backend.sql(`select code_attempts from public.bookings where id = '${id}'`)).toBe('5');
    expect(await t.api.confirmDelivery(id, code)).toEqual({ ok: false, attempts_left: 0 });
    await s.api.renewCode(id);
    expect((await t.api.confirmDelivery(id, (await s.api.booking(id))!.code!)).ok).toBe(true);
  });

  it('le même paiement annoncé cinq fois ne compte qu’une fois', async () => {
    const [t, s] = await Promise.all([traveler(), signUp('Awa')]);
    const trip = await publish(t.api);
    const id = await book(s.api, trip);
    await s.api.payBooking(id, async (secret) => {
      await card(secret);
      const intent = backend.stripe.intents.get(secret.split('_secret')[0]!)!;
      const answers = await Promise.all(Array.from({ length: 5 }, () => backend.stripe.notify('payment_intent.succeeded', intent)));
      expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 200, 200]);
      return true;
    });
    expect((await s.api.booking(id))!.events.filter((e) => e.kind === 'paid')).toHaveLength(1);
    expect((await t.api.trip(trip))!.kg_left).toBe(5);
  });
});

describe('quand Stripe tombe en panne', () => {
  it.each(['before', 'after'] as const)('un virement interrompu (%s) finit par partir, une seule fois', async (when) => {
    const [t, s] = await Promise.all([traveler(), signUp('Awa')]);
    await t.api.setUpPayouts(visit);
    const trip = await publish(t.api);
    const id = await book(s.api, trip);
    await s.api.payBooking(id, card);
    await deliver(t.api, trip, id, (await s.api.booking(id))!.code!);
    backend.stripe.failures.push({ path: '/v1/transfers', when });
    await backend.worker();
    expect(await job(id)).toMatchObject({ status: 'pending', attempts: 1, last_error: 'Panne simulée' });
    await hurry();
    await Promise.all([backend.worker(), backend.worker()]);
    expect(await job(id)).toMatchObject({ status: 'done' });
    expect(backend.stripe.transfers.filter((x) => x.transfer_group === id)).toHaveLength(1);
  });
});

describe('portes fermées', () => {
  it('refuse les faux messages Stripe et les appels sans mot de passe', async () => {
    expect((await backend.stripe.notify('payment_intent.succeeded', { id: 'pi_x' }, 'whsec_faux')).status).toBe(400);
    expect((await fetch(backend.stripe.webhookUrl, { method: 'POST', body: '{}' })).status).toBe(400);
    expect((await backend.worker('mauvais')).status).toBe(403);
    const stripe = `${backend.url}/functions/v1/stripe`;
    expect((await fetch(stripe, { method: 'POST', body: '{"action":"identity"}' })).status).toBe(401);
    expect((await fetch(stripe, { method: 'POST', headers: { apikey: PUBLISHABLE_KEY, authorization: `Bearer ${PUBLISHABLE_KEY}` }, body: '{}' })).status).toBe(401);
  });

  it('ne laisse ni payer, ni voir, ni photographier à la place d’un autre', async () => {
    const [t, s, thief] = await Promise.all([traveler(), signUp('Awa'), signUp('Voleur')]);
    const trip = await publish(t.api);
    const id = await book(s.api, trip);
    await expect(thief.api.payBooking(id, card)).rejects.toThrow('booking_not_found');
    expect(await thief.api.booking(id)).toBeNull();
    const photos = (await s.api.booking(id))!.photo_paths;
    expect(await thief.api.photoUrls(photos)).toEqual([]);
    await expect(book(thief.api, trip, { photo_paths: photos })).rejects.toThrow('photo_required');
    await expect(thief.api.adminBoard()).resolves.toEqual({ disputes: [], reports: [], money: [] });
    await expect(thief.api.resolveDispute(id, 'pay', 'pour moi')).rejects.toThrow('forbidden');
  });

  it('ramène dans l’application, jamais ailleurs', async () => {
    const go = async (to: string) =>
      (await fetch(`${backend.url}/functions/v1/return?to=${to}`, { redirect: 'manual' })).headers.get('location');
    expect(await go('payouts')).toBe('zemi://account?from=payouts');
    expect(await go('https://pirate.example')).toBe('zemi://account');
  });
});

describe('identité, messages et compte', () => {
  it('une pièce refusée peut être reprise sans payer deux fois', async () => {
    const p = await signUp('Rodrigue');
    await p.api.verifyIdentity(async (url) => { await backend.stripe.verify(url.split('/').at(-1)!, false); });
    expect((await p.api.me())!.identity_status).toBe('failed');
    const before = backend.stripe.sessions.size;
    await p.api.verifyIdentity(visit);
    expect(backend.stripe.sessions.size).toBe(before);
    expect((await p.api.me())!.identity_status).toBe('verified');
  });

  it('un message prévient l’autre personne sur son téléphone', async () => {
    const [t, s] = await Promise.all([traveler(), signUp('Awa')]);
    await t.api.savePushToken(`ExponentPushToken[${t.id}]`);
    const trip = await publish(t.api);
    const chat = await s.api.openConversation(trip);
    await s.api.sendMessage(chat, 'Bonjour, prenez-vous des chaussures ?');
    expect(await t.api.conversations()).toMatchObject([{ other_name: 'Awa D.', unread: 1, last_body: 'Bonjour, prenez-vous des chaussures ?' }]);
    backend.stripe.deadTokens.add(`ExponentPushToken[${t.id}]`);
    await backend.worker();
    expect(backend.stripe.pushes.filter((p) => p.to.includes(t.id))).toMatchObject([
      { title: 'Awa D.', body: 'Bonjour, prenez-vous des chaussures ?', data: { url: `/chat/${chat}` } },
    ]);
    expect(await backend.sql(`select count(*) from public.push_tokens where user_id = '${t.id}'`)).toBe('0');
  });

  it('un compte supprimé ne laisse ni accès, ni pièce d’identité, ni photo', async () => {
    const [t, s] = await Promise.all([traveler(), signUp('Awa')]);
    await s.api.verifyIdentity(visit);
    const trip = await publish(t.api);
    const id = await book(s.api, trip);
    const [path] = (await s.api.booking(id))!.photo_paths;
    // Deux appuis rapprochés sur « Supprimer » : le second ne doit pas afficher d'erreur.
    await Promise.all([s.api.deleteAccount(), s.api.deleteAccount()]);
    expect(await s.api.me()).toBeNull();
    expect(backend.users.has(s.email)).toBe(false);
    expect([...backend.stripe.sessions.values()].find((x) => x.metadata.user_id === s.id)!.redaction).toBeTruthy();
    expect(backend.files.has(path!)).toBe(true);
    await backend.worker();
    expect(backend.files.has(path!)).toBe(false);
    expect((await t.api.trip(trip))!.kg_left).toBe(10);
  });
});
