import { beforeEach, describe, expect, it } from 'vitest';
import { createDemoApi, DEMO_CODE } from '@/api/demo';
import type { Api, NewBooking } from '@/api/types';
import { addDays, today } from '@/domain/dates';

let api: Api;
const parcel = (trip_id: string, total: number): NewBooking => ({
  trip_id, kg: 5, contents: ['vetements'], details: '', photo_paths: ['photo.jpg'],
  recipient_name: 'Clarisse', recipient_phone: '+2290155555555', declared: true, expected_total_cents: total,
});
const search = () => api.searchTrips('PAR-COO', 5, today(), addDays(today(), 60));

beforeEach(async () => {
  api = createDemoApi({ delay: 0 });
  await api.requestCode('awa@example.com');
  await api.signIn('awa@example.com', DEMO_CODE);
  await api.saveProfile('Awa', 'Dossou', '+33612345678');
});

describe('démonstration', () => {
  it('classe les voyageurs du moins cher au plus cher', async () => {
    const prices = (await search()).map((t) => t.price_cents);
    expect(prices.length).toBeGreaterThan(2);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
  });

  it('envoie un colis de bout en bout', async () => {
    const [trip] = await search();
    const id = await api.createBooking(parcel(trip!.id, 3700)); // 5 kg à 7 €, plus 2 € de frais
    expect((await api.booking(id))!.code).toBeNull();
    await api.payBooking(id, async () => true);
    expect((await api.booking(id))!.code).toMatch(/^\d{4}$/);
    expect((await api.trip(trip!.id))!.kg_left).toBe(trip!.kg_left - 5);
    for (let i = 0; i < 4; i++) await api.demo!.next(id);
    expect((await api.booking(id))!.status).toBe('delivered');
    await api.rate(id, 5, '');
    await expect(api.rate(id, 4, '')).rejects.toThrow('already_rated');
  });

  it('vend des kilos de bout en bout', async () => {
    const trip = {
      route_id: 'PAR-COO', departure_date: addDays(today(), 5), kg: 10, price_cents: 800,
      pickup_place: 'Gare de Lyon', dropoff_place: 'Haie Vive',
    };
    await expect(api.publishTrip(trip)).rejects.toThrow('identity_required');
    await api.verifyIdentity(async () => {});
    const id = await api.publishTrip(trip);
    await api.demo!.reserve(id);
    const [b] = await api.tripParcels(id);
    expect((await api.booking(b!.id))!.code).toBeNull(); // le voyageur ne voit jamais le code
    await api.acceptParcel(b!.id);
    await api.advanceTrip(id, 'in_transit');
    await api.advanceTrip(id, 'arrived');
    const code = api.demo!.code(b!.id);
    expect(await api.confirmDelivery(b!.id, code === '0000' ? '1111' : '0000')).toEqual({ ok: false, attempts_left: 4 });
    expect((await api.confirmDelivery(b!.id, code)).ok).toBe(true);
  });

  it('rend les kilos et garde les frais quand l’expéditeur annule', async () => {
    const [trip] = await search();
    const id = await api.createBooking(parcel(trip!.id, 3700));
    await api.payBooking(id, async () => true);
    await api.cancelBooking(id);
    expect(await api.booking(id)).toMatchObject({ status: 'cancelled', refund_cents: 3500 });
    expect((await api.trip(trip!.id))!.kg_left).toBe(trip!.kg_left);
  });

  it('refuse un total qui ne correspond pas', async () => {
    const [trip] = await search();
    await expect(api.createBooking(parcel(trip!.id, 100))).rejects.toThrow('price_changed');
  });
});
