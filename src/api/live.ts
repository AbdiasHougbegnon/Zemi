import type { AuthError, SupabaseClient } from '@supabase/supabase-js';
import { AppError } from '@/domain/errors';
import type { AdminBoard, Api, Booking, BookingEvent, Conversation, Me, Message, Review, Route, Settings, Trip } from './types';

const PERSON = 'id, display_name, identity_status, rating, rating_count, deliveries';
const ROUTE = 'id, origin, destination, destination_prefix, suggested_price_cents, max_price_cents';
const TRIP = `id, departure_date, kg_total, kg_left, price_cents, pickup_place, dropoff_place, status,
  route:routes(${ROUTE}), traveler:profiles!trips_traveler_id_fkey(${PERSON})`;
const BOOKING = `id, kg, price_cents, base_cents, fee_cents, total_cents, contents, details, photo_paths,
  recipient_name, recipient_phone, status, hold_expires_at, disputed_from, cancel_reason, refund_cents, paid_at, created_at,
  trip:trips(${TRIP}), sender:profiles!bookings_sender_id_fkey(${PERSON})`;
const PHOTOS = 'parcel-photos';

type Failure = { message: string; code?: string | undefined };
type Reply = { data: unknown; error: Failure | null };

const isOffline = (message: string) => /fetch|network|timed? ?out/i.test(message);

/** Les refus de la base arrivent avec le code P0001 et notre propre code d'erreur comme message. */
function toError(error: Failure): Error {
  if (error.code === 'P0001') return new AppError(error.message);
  if (isOffline(error.message)) return new AppError('network');
  return new Error(`${error.code ?? '?'} ${error.message}`);
}

function unwrap<T>({ data, error }: Reply): T {
  if (error) throw toError(error);
  return data as T;
}

function toAuthError(error: AuthError): Error {
  switch (error.code) {
    case 'otp_expired':
      return new AppError('code_invalid');
    case 'over_email_send_rate_limit':
    case 'over_request_rate_limit':
      return new AppError('code_too_soon');
    case 'email_address_invalid':
    case 'validation_failed':
      return new AppError('email_invalid');
    default:
      return toError(error);
  }
}

/** Version réelle : Supabase pour les données, Stripe à travers les fonctions du serveur. */
export function createLiveApi(db: SupabaseClient, readFile: (uri: string) => Promise<ArrayBuffer>): Api {
  const rpc = async <T = void>(name: string, args: Record<string, unknown> = {}): Promise<T> =>
    unwrap<T>(await db.rpc(name, args));

  async function server<T>(name: string, body: Record<string, unknown> = {}): Promise<T> {
    const { data, error } = await db.functions.invoke(name, { body });
    if (!error) return data as T;
    const answer = await (error as { context?: Partial<Response> }).context?.json?.().catch(() => null);
    throw answer?.error ? new AppError(answer.error) : toError(error);
  }
  const stripe = <T>(action: string, bookingId?: string) => server<T>('stripe', { action, booking_id: bookingId });

  async function userId(): Promise<string> {
    const { data } = await db.auth.getSession();
    if (!data.session) throw new AppError('auth_required');
    return data.session.user.id;
  }

  return {
    onUser(listener) {
      const { data } = db.auth.onAuthStateChange((_event, session) => listener(session?.user.id ?? null));
      return () => data.subscription.unsubscribe();
    },
    async requestCode(email) {
      const { error } = await db.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
      if (error) throw toAuthError(error);
    },
    async signIn(email, code) {
      const { error } = await db.auth.verifyOtp({ email, token: code, type: 'email' });
      if (error) throw toAuthError(error);
    },
    async signOut() {
      await db.auth.signOut({ scope: 'local' });
    },
    async deleteAccount() {
      await server('delete-account');
      await db.auth.signOut({ scope: 'local' });
    },

    async me() {
      const { data } = await db.auth.getSession();
      return data.session ? rpc<Me | null>('me') : null;
    },
    saveProfile: (first, last, phone) => rpc('save_profile', { p_first: first, p_last: last, p_phone: phone }),
    async verifyIdentity(open) {
      const { url } = await stripe<{ url?: string | null }>('identity');
      if (!url) return;
      await open(url);
      await stripe('identity-sync');
    },
    async setUpPayouts(open) {
      const { url } = await stripe<{ url: string }>('payouts');
      await open(url);
      await stripe('payouts-sync');
    },
    async refreshAccount() {
      await Promise.all([stripe('identity-sync'), stripe('payouts-sync')]);
    },
    savePushToken: (token) => rpc('save_push_token', { p_token: token }),
    dropPushToken: (token) => rpc('drop_push_token', { p_token: token }),

    async catalog() {
      const [routes, settings] = await Promise.all([
        db.from('routes').select(ROUTE).eq('active', true).order('position'),
        db.from('settings').select('fee_bps, fee_min_cents, keep_fee_on_sender_cancel, hold_minutes, max_days_ahead').single(),
      ]);
      return { routes: unwrap<Route[]>(routes), settings: unwrap<Settings>(settings) };
    },
    async searchTrips(routeId, kg, from, to) {
      return unwrap<Trip[]>(
        await db.from('trips').select(TRIP).eq('route_id', routeId).eq('status', 'open').gte('kg_left', kg)
          .gte('departure_date', from).lte('departure_date', to).order('price_cents').order('departure_date').limit(100),
      );
    },
    async trip(id) {
      return unwrap<Trip | null>(await db.from('trips').select(TRIP).eq('id', id).maybeSingle());
    },
    async reviews(target) {
      return unwrap<Review[]>(
        await db.from('reviews').select('booking_id, stars, comment, created_at').eq('target_id', target)
          .order('created_at', { ascending: false }).limit(20),
      );
    },
    async myTrips() {
      return unwrap<Trip[]>(
        await db.from('trips').select(TRIP).eq('traveler_id', await userId())
          .order('departure_date', { ascending: false }).limit(50),
      );
    },
    publishTrip: (trip) =>
      rpc<string>('publish_trip', {
        p_route: trip.route_id, p_date: trip.departure_date, p_kg: trip.kg, p_price_cents: trip.price_cents,
        p_pickup: trip.pickup_place, p_dropoff: trip.dropoff_place,
      }),
    closeTrip: (id) => rpc('close_trip', { p_trip: id }),
    cancelTrip: (id) => rpc('cancel_trip', { p_trip: id }),
    advanceTrip: (id, to) => rpc('advance_trip', { p_trip: id, p_to: to }),

    async uploadPhoto(uri) {
      const path = `${await userId()}/${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`;
      const { error } = await db.storage.from(PHOTOS).upload(path, await readFile(uri), { contentType: 'image/jpeg' });
      if (error) throw new AppError(isOffline(error.message) ? 'network' : 'photo_failed');
      return path;
    },
    async photoUrls(paths) {
      if (!paths.length) return [];
      const signed = unwrap<{ signedUrl: string | null }[]>(await db.storage.from(PHOTOS).createSignedUrls(paths, 3600));
      return signed.flatMap((photo) => photo.signedUrl ?? []);
    },
    createBooking: (booking) =>
      rpc<string>('create_booking', {
        p_trip: booking.trip_id, p_kg: booking.kg, p_contents: booking.contents, p_details: booking.details,
        p_photos: booking.photo_paths, p_recipient_name: booking.recipient_name, p_recipient_phone: booking.recipient_phone,
        p_declared: booking.declared, p_expected_total_cents: booking.expected_total_cents,
      }),
    async payBooking(id, sheet) {
      const { client_secret } = await stripe<{ client_secret: string }>('pay', id);
      if (!(await sheet(client_secret))) return false;
      await stripe('pay-sync', id);
      return true;
    },
    async myParcels() {
      return unwrap<Booking[]>(
        await db.from('bookings').select(BOOKING).eq('sender_id', await userId())
          .order('created_at', { ascending: false }).limit(100),
      );
    },
    async tripParcels(tripId) {
      let query = db.from('bookings').select(BOOKING).eq('traveler_id', await userId()).not('paid_at', 'is', null);
      if (tripId) query = query.eq('trip_id', tripId);
      return unwrap<Booking[]>(await query.order('created_at').limit(200));
    },
    async booking(id) {
      const [booking, code, events, review] = await Promise.all([
        db.from('bookings').select(BOOKING).eq('id', id).maybeSingle(),
        db.from('booking_codes').select('code').eq('booking_id', id).maybeSingle(),
        db.from('booking_events').select('id, kind, actor_id, note, created_at').eq('booking_id', id).order('id'),
        db.from('reviews').select('stars').eq('booking_id', id).maybeSingle(),
      ]);
      const found = unwrap<Booking | null>(booking);
      if (!found) return null;
      return {
        ...found,
        code: unwrap<{ code: string } | null>(code)?.code ?? null,
        events: unwrap<BookingEvent[]>(events),
        stars: unwrap<{ stars: number } | null>(review)?.stars ?? null,
      };
    },
    cancelBooking: (id, reason) => rpc('cancel_booking', { p_booking: id, p_reason: reason ?? null }),
    acceptParcel: (id) => rpc('accept_parcel', { p_booking: id }),
    confirmDelivery: (id, code) => rpc('confirm_delivery', { p_booking: id, p_code: code }),
    renewCode: (id) => rpc('renew_code', { p_booking: id }),
    rate: (id, stars, comment) => rpc('rate_booking', { p_booking: id, p_stars: stars, p_comment: comment }),
    openDispute: (id, reason) => rpc('open_dispute', { p_booking: id, p_reason: reason }),

    conversations: () => rpc<Conversation[]>('my_conversations'),
    conversation: async (id) => (await rpc<Conversation[]>('my_conversations', { p_id: id }))[0] ?? null,
    openConversation: (tripId, senderId) => rpc<string>('open_conversation', { p_trip: tripId, p_sender: senderId ?? null }),
    async messages(conversationId) {
      return unwrap<Message[]>(
        await db.from('messages').select('id, author_id, body, created_at').eq('conversation_id', conversationId)
          .order('id', { ascending: false }).limit(200),
      );
    },
    sendMessage: (conversationId, body) => rpc('send_message', { p_conversation: conversationId, p_body: body }),
    markRead: (conversationId) => rpc('mark_read', { p_conversation: conversationId }),

    report: (report) =>
      rpc('report_user', {
        p_target: report.target_id, p_reason: report.reason, p_details: report.details,
        p_booking: report.booking_id ?? null, p_conversation: report.conversation_id ?? null,
      }),
    block: (id) => rpc('block_user', { p_target: id }),
    unblock: (id) => rpc('unblock_user', { p_target: id }),
    blocks: () => rpc('my_blocks'),

    async adminBoard() {
      const [disputes, reports, money] = await Promise.all([
        db.from('bookings').select(BOOKING).eq('status', 'disputed').order('created_at'),
        db.from('reports')
          .select(`id, booking_id, conversation_id, reason, details, created_at, target:profiles!reports_target_id_fkey(${PERSON})`)
          .is('closed_at', null).order('created_at'),
        db.from('money_jobs').select('id, booking_id, kind, amount_cents, last_error').eq('status', 'failed').order('id'),
      ]);
      return {
        disputes: unwrap<AdminBoard['disputes']>(disputes),
        reports: unwrap<AdminBoard['reports']>(reports),
        money: unwrap<AdminBoard['money']>(money),
      };
    },
    resolveDispute: (id, outcome, note) => rpc('resolve_dispute', { p_booking: id, p_outcome: outcome, p_note: note }),
    closeReport: (id) => rpc('close_report', { p_report: id }),
    suspend: (id, suspended) => rpc('suspend_user', { p_user: id, p_suspended: suspended }),
    retryMoney: (id) => rpc('retry_money', { p_job: id }),

    watch(user, onChange) {
      const channel = db.channel(`zemi-${user}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, onChange)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, onChange)
        .subscribe();
      return () => void db.removeChannel(channel);
    },
  };
}
