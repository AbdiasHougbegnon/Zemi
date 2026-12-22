import type { Day } from '@/domain/dates';

export const CONTENTS = ['vetements', 'chaussures', 'cosmetiques', 'documents', 'electronique'] as const;
export type Content = (typeof CONTENTS)[number];

export const REPORT_REASONS = ['contenu_interdit', 'arnaque', 'comportement', 'paiement_hors_app', 'autre'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export type IdentityStatus = 'none' | 'pending' | 'verified' | 'failed';
export type BookingStatus =
  | 'pending_payment' | 'expired' | 'paid' | 'handed_over' | 'in_transit' | 'arrived' | 'delivered' | 'disputed' | 'cancelled';
export type CancelReason =
  | 'sender' | 'traveler' | 'trip_cancelled' | 'not_handed_over' | 'dispute' | 'late_payment' | 'account_deleted';

export type Route = {
  id: string;
  origin: string;
  destination: string;
  destination_prefix: string;
  suggested_price_cents: number;
  max_price_cents: number;
};
export type Settings = {
  fee_bps: number;
  fee_min_cents: number;
  keep_fee_on_sender_cancel: boolean;
  hold_minutes: number;
  max_days_ahead: number;
};
export type Catalog = { routes: Route[]; settings: Settings };

export type Me = {
  id: string;
  first_name: string;
  last_name: string;
  phone: string;
  display_name: string;
  identity_status: IdentityStatus;
  payouts_enabled: boolean;
  payouts_started: boolean;
  suspended: boolean;
  is_admin: boolean;
};

export type Person = {
  id: string;
  display_name: string;
  identity_status: IdentityStatus;
  rating: number | null;
  rating_count: number;
  deliveries: number;
};

export type Trip = {
  id: string;
  traveler: Person;
  route: Route;
  departure_date: Day;
  kg_total: number;
  kg_left: number;
  price_cents: number;
  pickup_place: string;
  dropoff_place: string;
  status: 'open' | 'closed' | 'cancelled';
};

export type Booking = {
  id: string;
  trip: Trip;
  sender: Person;
  kg: number;
  price_cents: number;
  base_cents: number;
  fee_cents: number;
  total_cents: number;
  contents: Content[];
  details: string | null;
  photo_paths: string[];
  recipient_name: string | null;
  recipient_phone: string | null;
  status: BookingStatus;
  hold_expires_at: string;
  disputed_from: BookingStatus | null;
  cancel_reason: CancelReason | null;
  refund_cents: number | null;
  paid_at: string | null;
  created_at: string;
};

export type BookingEvent = { id: number; kind: string; actor_id: string | null; note: string | null; created_at: string };
/** Le code n'est présent que pour l'expéditeur, une fois le colis payé. */
export type BookingDetail = Booking & { code: string | null; events: BookingEvent[]; stars: number | null };

export type Review = { booking_id: string; stars: number; comment: string | null; created_at: string };

export type Conversation = {
  id: string;
  trip_id: string;
  other_id: string;
  other_name: string;
  origin: string;
  destination: string;
  departure_date: Day;
  last_body: string | null;
  last_at: string | null;
  unread: number;
  blocked: boolean;
};
export type Message = { id: number; author_id: string; body: string; created_at: string };

export type Report = {
  id: number;
  target: Person | null;
  booking_id: string | null;
  conversation_id: string | null;
  reason: string;
  details: string | null;
  created_at: string;
};
export type FailedMoney = { id: number; booking_id: string; kind: 'transfer' | 'refund'; amount_cents: number; last_error: string | null };
export type AdminBoard = { disputes: Booking[]; reports: Report[]; money: FailedMoney[] };

export type NewTrip = {
  route_id: string;
  departure_date: Day;
  kg: number;
  price_cents: number;
  pickup_place: string;
  dropoff_place: string;
};
export type NewBooking = {
  trip_id: string;
  kg: number;
  contents: Content[];
  details: string;
  photo_paths: string[];
  recipient_name: string;
  recipient_phone: string;
  declared: boolean;
  expected_total_cents: number;
};
export type NewReport = {
  target_id: string;
  reason: ReportReason;
  details: string;
  booking_id?: string | undefined;
  conversation_id?: string | undefined;
};

/** Affiche le paiement Stripe. Renvoie false si la personne renonce. */
export type PaymentSheet = (clientSecret: string) => Promise<boolean>;
/** Ouvre une page Stripe et rend la main quand la personne revient. */
export type OpenPage = (url: string) => Promise<void>;

/**
 * Tout ce que l'application sait faire. Deux versions : live.ts (Supabase et Stripe)
 * et demo.ts (données fictives en mémoire). Les écrans ne voient pas la différence.
 */
export interface Api {
  // Connexion
  /** Appelle l'écouteur tout de suite puis à chaque connexion ou déconnexion. */
  onUser(listener: (userId: string | null) => void): () => void;
  requestCode(email: string): Promise<void>;
  signIn(email: string, code: string): Promise<void>;
  signOut(): Promise<void>;
  deleteAccount(): Promise<void>;

  // Compte
  me(): Promise<Me | null>;
  saveProfile(first: string, last: string, phone: string): Promise<void>;
  verifyIdentity(open: OpenPage): Promise<void>;
  setUpPayouts(open: OpenPage): Promise<void>;
  /** Redemande à Stripe où en sont l'identité et le compte bancaire. */
  refreshAccount(): Promise<void>;
  savePushToken(token: string): Promise<void>;
  dropPushToken(token: string): Promise<void>;

  // Voyages
  catalog(): Promise<Catalog>;
  searchTrips(routeId: string, kg: number, from: Day, to: Day): Promise<Trip[]>;
  trip(id: string): Promise<Trip | null>;
  reviews(userId: string): Promise<Review[]>;
  myTrips(): Promise<Trip[]>;
  publishTrip(trip: NewTrip): Promise<string>;
  closeTrip(id: string): Promise<void>;
  cancelTrip(id: string): Promise<void>;
  advanceTrip(id: string, to: 'in_transit' | 'arrived'): Promise<void>;

  // Colis
  uploadPhoto(uri: string): Promise<string>;
  photoUrls(paths: string[]): Promise<string[]>;
  createBooking(booking: NewBooking): Promise<string>;
  payBooking(id: string, sheet: PaymentSheet): Promise<boolean>;
  myParcels(): Promise<Booking[]>;
  tripParcels(tripId?: string): Promise<Booking[]>;
  booking(id: string): Promise<BookingDetail | null>;
  cancelBooking(id: string, reason?: string): Promise<void>;
  acceptParcel(id: string): Promise<void>;
  confirmDelivery(id: string, code: string): Promise<{ ok: boolean; attempts_left: number }>;
  renewCode(id: string): Promise<void>;
  rate(id: string, stars: number, comment: string): Promise<void>;
  openDispute(id: string, reason: string): Promise<void>;

  // Messages
  conversations(): Promise<Conversation[]>;
  conversation(id: string): Promise<Conversation | null>;
  openConversation(tripId: string, senderId?: string): Promise<string>;
  messages(conversationId: string): Promise<Message[]>;
  sendMessage(conversationId: string, body: string): Promise<void>;
  markRead(conversationId: string): Promise<void>;

  // Sécurité
  report(report: NewReport): Promise<void>;
  block(userId: string): Promise<void>;
  unblock(userId: string): Promise<void>;
  blocks(): Promise<{ id: string; display_name: string }[]>;

  // Administration
  adminBoard(): Promise<AdminBoard>;
  resolveDispute(bookingId: string, outcome: 'refund' | 'pay' | 'resume', note: string): Promise<void>;
  closeReport(id: number): Promise<void>;
  suspend(userId: string, suspended: boolean): Promise<void>;
  retryMoney(id: number): Promise<void>;

  /** Prévient quand quelque chose a changé sur le serveur. Renvoie de quoi se désabonner. */
  watch(userId: string, onChange: () => void): () => void;

  /** Présent seulement en démonstration : joue le rôle de l'autre personne. */
  demo?: {
    /** Passe le colis à l'étape suivante. */
    next(bookingId: string): Promise<void>;
    /** Un expéditeur fictif réserve et paie sur ce voyage. */
    reserve(tripId: string): Promise<void>;
    /** Le code que le destinataire donnerait. */
    code(bookingId: string): string;
  };
}
