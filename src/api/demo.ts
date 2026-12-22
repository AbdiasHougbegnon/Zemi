import { addDays, today } from '@/domain/dates';
import { AppError } from '@/domain/errors';
import { quote } from '@/domain/money';
import type {
  Api, Booking, BookingDetail, BookingStatus, CancelReason, Catalog, Conversation, Me, Message, Person, Review, Trip,
} from './types';

const ME = 'moi';
export const DEMO_CODE = '123456';

const CATALOG: Catalog = {
  routes: [{
    id: 'PAR-COO', origin: 'Paris', destination: 'Cotonou', destination_prefix: '+229',
    suggested_price_cents: 800, max_price_cents: 1000,
  }],
  settings: { fee_bps: 500, fee_min_cents: 200, keep_fee_on_sender_cancel: true, hold_minutes: 15, max_days_ahead: 60 },
};

type Stored = BookingDetail & { attempts: number };
type Thread = { id: string; trip: Trip; sender: Person; messages: Message[]; unread: number; answered: boolean };

const person = (id: string, display_name: string, rating: number | null = null, rating_count = 0): Person => ({
  id, display_name, rating, rating_count, deliveries: rating_count + 2, identity_status: 'verified',
});

/**
 * Version de démonstration : tout est fictif, gardé en mémoire et perdu à la fermeture.
 * Elle applique les mêmes règles que le serveur, sauf la date du vol, pour tout essayer d'un coup.
 */
export function createDemoApi({ delay = 250 }: { delay?: number } = {}): Api {
  const route = CATALOG.routes[0]!;
  const start = today();
  let serial = 0;
  const id = (prefix: string) => `${prefix}-${++serial}`;
  const now = () => new Date().toISOString();
  const newCode = () => String(Math.floor(Math.random() * 10_000)).padStart(4, '0');

  const trip = (traveler: Person, inDays: number, kg: number, price: number, from: string, to: string): Trip => ({
    id: id('voyage'), traveler, route, departure_date: addDays(start, inDays), kg_total: kg, kg_left: kg,
    price_cents: price, pickup_place: from, dropoff_place: to, status: 'open',
  });
  const trips: Trip[] = [
    trip(person('aicha', 'Aïcha D.', 4.9, 31), 4, 12, 800, 'Gare du Nord, Paris 10e', 'Haie Vive'),
    trip(person('rodrigue', 'Rodrigue H.', 4.7, 18), 6, 10, 850, 'Château Rouge, Paris 18e', 'Fidjrossè'),
    trip(person('mireille', 'Mireille A.', 4.8, 44), 8, 20, 750, 'Mairie de Montreuil', 'Akpakpa'),
    trip(person('fabrice', 'Fabrice K.', 4.5, 9), 11, 21, 700, 'Créteil Université', 'Cadjèhoun'),
    trip(person('sonia', 'Sonia T.', 5, 6), 16, 4, 1000, 'Place de la Nation, Paris 12e', 'Ganhi'),
  ];
  const reviews: Record<string, Review[]> = Object.fromEntries(trips.map((t, i) => [t.traveler.id, [
    { booking_id: `avis-${i}a`, stars: 5, comment: 'Colis remis le jour même de l’arrivée. Merci !', created_at: `${addDays(start, -12 - i)}T10:00:00Z` },
    { booking_id: `avis-${i}b`, stars: 4, comment: 'Voyageur ponctuel et sérieux.', created_at: `${addDays(start, -30 - i)}T10:00:00Z` },
  ]]));

  let listener: ((userId: string | null) => void) | null = null;
  let signedIn = false;
  let profile: Me | null = null;
  const watchers = new Set<() => void>();
  const blocked = new Map<string, string>();

  const mePerson = (): Person => ({
    id: ME, display_name: profile?.display_name ?? 'Vous', identity_status: profile?.identity_status ?? 'none',
    rating: null, rating_count: 0, deliveries: 0,
  });

  function makeBooking(sender: Person, on: Trip, kg: number, name: string, status: BookingStatus): Stored {
    const price = quote(kg, on.price_cents, CATALOG.settings);
    on.kg_left -= kg;
    return {
      id: id('colis'), trip: on, sender, kg, price_cents: on.price_cents,
      base_cents: price.base, fee_cents: price.fee, total_cents: price.total,
      contents: ['vetements', 'cosmetiques'], details: null, photo_paths: [],
      recipient_name: name, recipient_phone: '+2290155555555', status,
      hold_expires_at: new Date(Date.now() + CATALOG.settings.hold_minutes * 60_000).toISOString(),
      disputed_from: null, cancel_reason: null, refund_cents: null,
      paid_at: status === 'pending_payment' ? null : now(), created_at: now(),
      code: newCode(), events: [], stars: null, attempts: 0,
    };
  }
  const bookings: Stored[] = [
    makeBooking(mePerson(), trips[1]!, 3, 'Clarisse', 'handed_over'),
    makeBooking(mePerson(), trips[3]!, 6, 'Oncle Paul', 'paid'),
  ];
  const message = (author_id: string, body: string): Message => ({ id: ++serial, author_id, body, created_at: now() });
  const threads: Thread[] = [{
    id: id('conversation'), trip: trips[1]!, sender: mePerson(), unread: 1, answered: true,
    messages: [
      message('rodrigue', 'Bonjour ! Il me reste de la place. Que voulez-vous envoyer ?'),
      message(ME, 'Bonjour, des vêtements et deux crèmes.'),
      message('rodrigue', 'Parfait. Laissez le colis ouvert, on vérifie ensemble à la remise.'),
    ],
  }];

  /** Attend un peu, comme un vrai réseau, et renvoie une copie que les écrans peuvent comparer. */
  async function run<T>(work: () => T): Promise<T> {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    for (const b of bookings) {
      if (b.status === 'pending_payment' && Date.parse(b.hold_expires_at) < Date.now()) {
        b.status = 'expired';
        b.trip.kg_left += b.kg;
      }
    }
    const result = work();
    return result === undefined ? result : JSON.parse(JSON.stringify(result));
  }

  function account(): Me {
    if (!signedIn) throw new AppError('auth_required');
    if (!profile) throw new AppError('profile_required');
    return profile;
  }
  const findTrip = (tripId: string) => {
    const found = trips.find((t) => t.id === tripId);
    if (!found) throw new AppError('trip_unavailable');
    return found;
  };
  const findBooking = (bookingId: string) => {
    const found = bookings.find((b) => b.id === bookingId);
    if (!found) throw new AppError('booking_not_found');
    return found;
  };
  function step(b: Stored, from: BookingStatus[], to: BookingStatus) {
    if (!from.includes(b.status)) throw new AppError('step_invalid');
    b.status = to;
  }
  function cancel(b: Stored, reason: CancelReason, refund: number) {
    if (b.status === 'pending_payment' || b.status === 'paid') b.trip.kg_left += b.kg;
    b.refund_cents = b.paid_at ? refund : null;
    b.status = 'cancelled';
    b.cancel_reason = reason;
  }
  const visible = (b: Stored): Booking => {
    const { code: _code, events: _events, stars: _stars, attempts: _attempts, ...booking } = b;
    return booking;
  };
  const threadView = (t: Thread): Conversation => {
    const other = t.trip.traveler.id === ME ? t.sender : t.trip.traveler;
    const last = t.messages.at(-1);
    return {
      id: t.id, trip_id: t.trip.id, other_id: other.id, other_name: other.display_name,
      origin: route.origin, destination: route.destination, departure_date: t.trip.departure_date,
      last_body: last?.body ?? null, last_at: last?.created_at ?? null, unread: t.unread, blocked: blocked.has(other.id),
    };
  };
  const findThread = (threadId: string) => {
    const found = threads.find((t) => t.id === threadId);
    if (!found) throw new AppError('conversation_not_found');
    return found;
  };
  const setSession = (value: boolean) => {
    signedIn = value;
    listener?.(value ? ME : null);
  };

  return {
    onUser(next) {
      listener = next;
      next(signedIn ? ME : null);
      return () => { listener = null; };
    },
    requestCode: (email) => run(() => {
      if (!/^\S+@\S+\.\S+$/.test(email)) throw new AppError('email_invalid');
    }),
    signIn: (_email, code) => run(() => {
      if (code !== DEMO_CODE) throw new AppError('code_invalid');
      setSession(true);
    }),
    signOut: () => run(() => setSession(false)),
    deleteAccount: () => run(() => {
      const active = ['paid', 'handed_over', 'in_transit', 'arrived', 'disputed'];
      if (bookings.some((b) => active.includes(b.status))) throw new AppError('active_bookings');
      profile = null;
      setSession(false);
    }),

    me: () => run(() => (signedIn ? profile : null)),
    saveProfile: (first, last, phone) => run(() => {
      if (!signedIn) throw new AppError('auth_required');
      if (!first.trim() || !last.trim()) throw new AppError('name_invalid');
      const display_name = `${first.trim()} ${last.trim()[0]!.toUpperCase()}.`;
      profile = {
        id: ME, identity_status: 'none', payouts_enabled: false, payouts_started: false, suspended: false, is_admin: false,
        ...profile, first_name: first.trim(), last_name: last.trim(), phone, display_name,
      };
    }),
    verifyIdentity: () => run(() => { account().identity_status = 'verified'; }),
    setUpPayouts: () => run(() => { Object.assign(account(), { payouts_started: true, payouts_enabled: true }); }),
    refreshAccount: () => run(() => undefined),
    savePushToken: () => run(() => undefined),
    dropPushToken: () => run(() => undefined),

    catalog: () => run(() => CATALOG),
    searchTrips: (routeId, kg, from, to) => run(() =>
      trips
        .filter((t) => t.route.id === routeId && t.status === 'open' && t.kg_left >= kg
          && t.departure_date >= from && t.departure_date <= to && !blocked.has(t.traveler.id))
        .sort((a, b) => a.price_cents - b.price_cents || a.departure_date.localeCompare(b.departure_date))),
    trip: (tripId) => run(() => trips.find((t) => t.id === tripId) ?? null),
    reviews: (userId) => run(() => reviews[userId] ?? []),
    myTrips: () => run(() => trips.filter((t) => t.traveler.id === ME).reverse()),
    publishTrip: (input) => run(() => {
      if (account().identity_status !== 'verified') throw new AppError('identity_required');
      if (input.departure_date < today()) throw new AppError('date_invalid');
      if (input.kg < 1 || input.kg > 46) throw new AppError('kg_invalid');
      if (input.price_cents < 100 || input.price_cents > route.max_price_cents) throw new AppError('price_invalid');
      if (input.pickup_place.trim().length < 3 || input.dropoff_place.trim().length < 3) throw new AppError('place_invalid');
      const added: Trip = {
        id: id('voyage'), traveler: mePerson(), route, departure_date: input.departure_date, kg_total: input.kg,
        kg_left: input.kg, price_cents: input.price_cents, pickup_place: input.pickup_place.trim(),
        dropoff_place: input.dropoff_place.trim(), status: 'open',
      };
      trips.push(added);
      return added.id;
    }),
    closeTrip: (tripId) => run(() => { findTrip(tripId).status = 'closed'; }),
    cancelTrip: (tripId) => run(() => {
      const mine = bookings.filter((b) => b.trip.id === tripId);
      if (mine.some((b) => ['handed_over', 'in_transit', 'arrived', 'delivered', 'disputed'].includes(b.status))) {
        throw new AppError('trip_in_progress');
      }
      for (const b of mine) if (['pending_payment', 'paid'].includes(b.status)) cancel(b, 'trip_cancelled', b.total_cents);
      findTrip(tripId).status = 'cancelled';
    }),
    advanceTrip: (tripId, to) => run(() => {
      const from = to === 'in_transit' ? 'handed_over' : 'in_transit';
      const ready = bookings.filter((b) => b.trip.id === tripId && b.status === from);
      if (!ready.length) throw new AppError('step_invalid');
      for (const b of ready) b.status = to;
      if (to === 'in_transit') findTrip(tripId).status = 'closed';
    }),

    uploadPhoto: (uri) => run(() => uri),
    photoUrls: (paths) => run(() => paths),
    createBooking: (input) => run(() => {
      account();
      const on = findTrip(input.trip_id);
      if (!input.declared) throw new AppError('declaration_required');
      if (!input.contents.length) throw new AppError('contents_invalid');
      if (!input.photo_paths.length) throw new AppError('photo_required');
      if (on.traveler.id === ME) throw new AppError('own_trip');
      if (on.status !== 'open') throw new AppError('trip_unavailable');
      if (input.kg > on.kg_left) throw new AppError('not_enough_kg');
      if (quote(input.kg, on.price_cents, CATALOG.settings).total !== input.expected_total_cents) {
        throw new AppError('price_changed');
      }
      const added = makeBooking(mePerson(), on, input.kg, input.recipient_name.trim(), 'pending_payment');
      Object.assign(added, {
        contents: input.contents, details: input.details.trim() || null, photo_paths: input.photo_paths,
        recipient_phone: input.recipient_phone,
      });
      bookings.unshift(added);
      return added.id;
    }),
    payBooking: (bookingId) => run(() => {
      const b = findBooking(bookingId);
      if (b.paid_at) throw new AppError('already_paid');
      if (b.status !== 'pending_payment') throw new AppError('hold_expired');
      b.status = 'paid';
      b.paid_at = now();
      return true;
    }),
    myParcels: () => run(() => bookings.filter((b) => b.sender.id === ME).map(visible)),
    tripParcels: (tripId) => run(() =>
      bookings.filter((b) => b.trip.traveler.id === ME && b.paid_at && (!tripId || b.trip.id === tripId)).map(visible)),
    booking: (bookingId) => run(() => {
      const b = bookings.find((x) => x.id === bookingId);
      if (!b) return null;
      return { ...visible(b), events: b.events, stars: b.stars, code: b.sender.id === ME && b.paid_at ? b.code : null };
    }),
    cancelBooking: (bookingId) => run(() => {
      const b = findBooking(bookingId);
      if (b.status !== 'pending_payment' && b.status !== 'paid') throw new AppError('step_invalid');
      if (b.sender.id === ME) cancel(b, 'sender', b.base_cents);
      else cancel(b, 'traveler', b.total_cents);
    }),
    acceptParcel: (bookingId) => run(() => step(findBooking(bookingId), ['paid'], 'handed_over')),
    confirmDelivery: (bookingId, code) => run(() => {
      const b = findBooking(bookingId);
      if (b.status !== 'in_transit' && b.status !== 'arrived') throw new AppError('step_invalid');
      if (b.attempts >= 5) return { ok: false, attempts_left: 0 };
      if (code !== b.code) return { ok: false, attempts_left: 5 - ++b.attempts };
      b.status = 'delivered';
      return { ok: true, attempts_left: 0 };
    }),
    renewCode: (bookingId) => run(() => { Object.assign(findBooking(bookingId), { code: newCode(), attempts: 0 }); }),
    rate: (bookingId, stars) => run(() => {
      const b = findBooking(bookingId);
      if (b.status !== 'delivered') throw new AppError('step_invalid');
      if (b.stars) throw new AppError('already_rated');
      b.stars = stars;
    }),
    openDispute: (bookingId, reason) => run(() => {
      const b = findBooking(bookingId);
      if (reason.trim().length < 5) throw new AppError('reason_required');
      const from = b.status;
      step(b, ['paid', 'handed_over', 'in_transit', 'arrived'], 'disputed');
      b.disputed_from = from;
      b.events.push({ id: ++serial, kind: 'disputed', actor_id: ME, note: reason.trim(), created_at: now() });
    }),

    conversations: () => run(() =>
      threads.filter((t) => t.messages.length).map(threadView)
        .sort((a, b) => (b.last_at ?? '').localeCompare(a.last_at ?? ''))),
    conversation: (threadId) => run(() => {
      const found = threads.find((t) => t.id === threadId);
      return found ? threadView(found) : null;
    }),
    openConversation: (tripId, senderId) => run(() => {
      account();
      const on = findTrip(tripId);
      const sender = on.traveler.id === ME ? bookings.find((b) => b.sender.id === senderId)?.sender : mePerson();
      if (!sender) throw new AppError('own_trip');
      const existing = threads.find((t) => t.trip.id === tripId && t.sender.id === sender.id);
      if (existing) return existing.id;
      const added: Thread = { id: id('conversation'), trip: on, sender, messages: [], unread: 0, answered: false };
      threads.push(added);
      return added.id;
    }),
    messages: (threadId) => run(() => [...findThread(threadId).messages].reverse()),
    sendMessage: (threadId, body) => run(() => {
      const t = findThread(threadId);
      const other = threadView(t);
      if (other.blocked) throw new AppError('blocked');
      if (!body.trim()) throw new AppError('message_invalid');
      t.messages.push(message(ME, body.trim()));
      if (t.answered) return;
      t.answered = true;
      setTimeout(() => {
        t.messages.push(message(other.other_id, 'Bonjour ! C’est noté, on vérifiera le contenu ensemble à la remise.'));
        t.unread++;
        watchers.forEach((notify) => notify());
      }, 1500);
    }),
    markRead: (threadId) => run(() => { findThread(threadId).unread = 0; }),

    report: () => run(() => undefined),
    block: (userId) => run(() => {
      const name = [...trips.map((t) => t.traveler), ...bookings.map((b) => b.sender)].find((p) => p.id === userId);
      blocked.set(userId, name?.display_name ?? 'Personne bloquée');
    }),
    unblock: (userId) => run(() => { blocked.delete(userId); }),
    blocks: () => run(() => [...blocked].map(([userId, display_name]) => ({ id: userId, display_name }))),

    adminBoard: () => run(() => { throw new AppError('forbidden'); }),
    resolveDispute: () => run(() => { throw new AppError('forbidden'); }),
    closeReport: () => run(() => { throw new AppError('forbidden'); }),
    suspend: () => run(() => { throw new AppError('forbidden'); }),
    retryMoney: () => run(() => { throw new AppError('forbidden'); }),

    watch(_userId, onChange) {
      watchers.add(onChange);
      return () => { watchers.delete(onChange); };
    },

    demo: {
      next: (bookingId) => run(() => {
        const b = findBooking(bookingId);
        const order: BookingStatus[] = ['paid', 'handed_over', 'in_transit', 'arrived', 'delivered'];
        const following = order[order.indexOf(b.status) + 1];
        if (order.includes(b.status) && following) b.status = following;
      }),
      reserve: (tripId) => run(() => {
        const on = findTrip(tripId);
        if (!on.kg_left) throw new AppError('not_enough_kg');
        const sender = person(id('expediteur'), 'Awa S.');
        bookings.push(makeBooking(sender, on, Math.min(3, on.kg_left), 'Clarisse', 'paid'));
      }),
      code: (bookingId) => findBooking(bookingId).code ?? '',
    },
  };
}
