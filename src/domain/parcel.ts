import type { Booking, BookingStatus, Content, Person, ReportReason, Route } from '@/api/types';
import { euros } from './money';

export const CONTENT_LABELS: Record<Content, string> = {
  vetements: 'Vêtements',
  chaussures: 'Chaussures',
  cosmetiques: 'Cosmétiques',
  documents: 'Documents',
  electronique: 'Petit électronique',
};

export const REASON_LABELS: Record<ReportReason, string> = {
  contenu_interdit: 'Objet interdit',
  arnaque: 'Tentative d’arnaque',
  comportement: 'Comportement déplacé',
  paiement_hors_app: 'Demande de paiement hors de l’application',
  autre: 'Autre problème',
};

const STEPS = ['paid', 'handed_over', 'in_transit', 'arrived', 'delivered'] as const;

/** Les cinq étapes, avec l'avancement. Pendant un litige, on montre l'étape où le colis s'est arrêté. */
export function steps(booking: Pick<Booking, 'status' | 'disputed_from'>, route: Pick<Route, 'origin' | 'destination'>) {
  const status = booking.status === 'disputed' ? booking.disputed_from : booking.status;
  const current = STEPS.indexOf(status as (typeof STEPS)[number]);
  const labels = [
    'Réservé et payé',
    'Colis contrôlé et confié au voyageur',
    `Vol parti de ${route.origin}`,
    `Arrivé à ${route.destination}`,
    'Remis au destinataire',
  ];
  return labels.map((label, i) => ({ label, done: i <= current, current: i === current }));
}

/** Part du trajet accomplie, de 0 à 1. */
export function progress(booking: Pick<Booking, 'status' | 'disputed_from'>): number {
  const status = booking.status === 'disputed' ? booking.disputed_from : booking.status;
  return (STEPS.indexOf(status as (typeof STEPS)[number]) + 1) / STEPS.length;
}

export function statusLabel(
  booking: Pick<Booking, 'status'>, route: Pick<Route, 'origin' | 'destination'>, as: 'sender' | 'traveler',
): string {
  const labels: Record<BookingStatus, string> = {
    pending_payment: 'À payer',
    expired: 'Réservation expirée',
    paid: as === 'sender' ? 'Payé, à remettre au voyageur' : 'À récupérer et à contrôler',
    handed_over: as === 'sender' ? 'Confié au voyageur' : 'Pris en charge',
    in_transit: `Vol parti de ${route.origin}`,
    arrived: `Arrivé à ${route.destination}`,
    delivered: 'Remis au destinataire',
    disputed: 'Problème en cours d’examen',
    cancelled: 'Annulé',
  };
  return labels[booking.status];
}

export const isActive = (status: BookingStatus) =>
  ['pending_payment', 'paid', 'handed_over', 'in_transit', 'arrived', 'disputed'].includes(status);

/** Pourquoi le colis est annulé et ce qui est remboursé, vu par l'expéditeur. */
export function cancellationText(booking: Pick<Booking, 'cancel_reason' | 'refund_cents'>): string {
  const reasons: Record<NonNullable<Booking['cancel_reason']>, string> = {
    sender: 'Vous avez annulé cet envoi.',
    traveler: 'Le voyageur n’a pas pris ce colis.',
    trip_cancelled: 'Le voyageur a annulé son voyage.',
    not_handed_over: 'Le voyage est passé sans votre colis.',
    dispute: 'Le litige est réglé en votre faveur.',
    late_payment: 'Votre paiement est arrivé après la fin de la réservation.',
    account_deleted: 'Le compte a été supprimé.',
  };
  const reason = booking.cancel_reason ? reasons[booking.cancel_reason] : 'Cet envoi est annulé.';
  if (!booking.refund_cents) return `${reason} Rien n’a été débité.`;
  return `${reason} ${euros(booking.refund_cents)} vous sont remboursés sous 5 à 10 jours.`;
}

/** « 4,9 sur 5, identité vérifiée » */
export function reputation(person: Pick<Person, 'rating' | 'identity_status'>): string {
  const rating = person.rating === null ? 'Pas encore noté' : `${String(person.rating).replace('.', ',')} sur 5`;
  return person.identity_status === 'verified' ? `${rating}, identité vérifiée` : rating;
}

/** Initiales pour l'avatar : « Aïcha D. » → « AD » */
export const initials = (name: string) =>
  name.split(' ').map((word) => word[0] ?? '').join('').slice(0, 2).toUpperCase();

/** « 1 voyageur », « 3 voyageurs », « 2 colis livrés » : chaque mot s'accorde. */
export const plural = (count: number, words: string) =>
  `${count} ${words.split(' ').map((word) => (count > 1 && !word.endsWith('s') ? `${word}s` : word)).join(' ')}`;
