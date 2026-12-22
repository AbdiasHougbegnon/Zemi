/** Erreur attendue, avec un code que messageFor() sait expliquer. */
export class AppError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'AppError';
  }
}

const MESSAGES: Record<string, string> = {
  network: 'Pas de connexion. Vérifiez votre réseau, puis réessayez.',
  auth_required: 'Connectez-vous pour continuer.',
  profile_required: 'Complétez votre profil pour continuer.',
  account_suspended: 'Votre compte est suspendu. Écrivez-nous pour en savoir plus.',
  email_invalid: 'Cette adresse e-mail n’est pas valide.',
  code_invalid: 'Code incorrect ou expiré. Demandez-en un nouveau.',
  code_too_soon: 'Un code vient de partir. Attendez une minute avant d’en demander un autre.',
  name_invalid: 'Indiquez un nom et un prénom.',
  phone_invalid: 'Ce numéro de téléphone n’est pas valide.',

  identity_required: 'Vérifiez votre identité avant de publier.',
  identity_limit: 'Trop de vérifications. Écrivez-nous pour débloquer votre compte.',
  route_unavailable: 'Ce trajet n’est pas encore ouvert.',
  date_invalid: 'Choisissez une date de vol à venir.',
  kg_invalid: 'Le poids doit être compris entre 1 et 46 kg.',
  price_invalid: 'Ce prix dépasse la limite pour ce trajet.',
  place_invalid: 'Indiquez les deux lieux de rendez-vous.',
  too_many_trips: 'Vous avez déjà cinq annonces ouvertes.',
  trip_unavailable: 'Ce voyage n’est plus disponible.',
  trip_in_progress: 'Des colis vous ont déjà été confiés : ce voyage ne peut plus être annulé.',
  too_early: 'Vous pourrez confirmer le départ le jour du vol.',

  own_trip: 'C’est votre propre voyage.',
  not_enough_kg: 'Il ne reste plus assez de kilos. Réduisez le poids.',
  contents_invalid: 'Indiquez ce que contient le colis.',
  photo_required: 'Ajoutez au moins une photo du contenu.',
  photo_failed: 'La photo n’a pas pu être envoyée. Réessayez.',
  recipient_invalid: 'Indiquez le nom et le téléphone du destinataire.',
  declaration_required: 'Cochez la case sur les objets interdits pour continuer.',
  price_changed: 'Le prix a changé. Vérifiez le nouveau total.',
  too_many_holds: 'Vous avez déjà trois réservations à payer. Payez-les ou annulez-les.',
  hold_expired: 'Le délai de paiement est dépassé. Réservez à nouveau.',
  already_paid: 'Ce colis est déjà payé.',
  payment_failed: 'Le paiement n’a pas abouti. Essayez une autre carte.',
  payment_mobile_only: 'Le paiement se fait dans l’application iPhone ou Android.',
  booking_not_found: 'Ce colis est introuvable.',
  step_invalid: 'Cette étape n’est plus possible. Actualisez la page.',
  stars_invalid: 'Choisissez une note de 1 à 5.',
  already_rated: 'Vous avez déjà noté ce voyageur.',
  active_bookings: 'Vous avez des colis en cours. Vous pourrez supprimer votre compte ensuite.',
  payment_pending: 'Un paiement est encore en attente. Vous pourrez supprimer votre compte ensuite.',

  conversation_not_found: 'Cette conversation est introuvable.',
  message_invalid: 'Votre message est vide ou trop long.',
  blocked: 'Vous ne pouvez plus échanger avec cette personne.',
  reason_required: 'Expliquez le problème en quelques mots.',
  motive_required: 'Choisissez ce qui s’est passé.',
  target_invalid: 'Cette personne est introuvable.',
  too_many_requests: 'Trop d’envois à la suite. Patientez un peu.',
  forbidden: 'Cette page est réservée à l’équipe.',
};

const FALLBACK = 'Un problème est survenu. Réessayez dans un instant.';

export function messageFor(error: unknown): string {
  return (error instanceof AppError && MESSAGES[error.code]) || FALLBACK;
}
export const knownErrors = Object.keys(MESSAGES);
