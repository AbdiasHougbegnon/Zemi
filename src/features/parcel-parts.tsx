import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, StyleSheet, TextInput, View } from 'react-native';
import { api } from '@/api';
import { useAction } from '@/api/hooks';
import type { BookingDetail } from '@/api/types';
import { AppError } from '@/domain/errors';
import { euros } from '@/domain/money';
import { CONTENT_LABELS, plural, steps } from '@/domain/parcel';
import { displayPhone } from '@/domain/phone';
import { confirm } from '@/lib/confirm';
import { share } from '@/lib/share';
import { Button, Field, Stars } from '@/ui/controls';
import { StepDot } from '@/ui/icon';
import { ErrorText, Fact, Notice } from '@/ui/layout';
import { Text } from '@/ui/text';
import { colors, fonts } from '@/ui/theme';
import { ParcelPhotos } from './photos';

/** Les cinq étapes, de la réservation à la remise. */
export function Steps({ booking }: { booking: BookingDetail }) {
  const rail = steps(booking, booking.trip.route);
  return (
    <View>
      {rail.map(({ label, done, current }, i) => (
        <View key={label} style={styles.step} accessible accessibilityLabel={`${label} : ${done ? 'fait' : 'à venir'}`}>
          <View style={styles.rail}>
            <StepDot done={done} />
            {i < rail.length - 1 && <View style={[styles.thread, rail[i + 1]!.done && { backgroundColor: colors.indigo }]} />}
          </View>
          <Text kind={current ? 'strong' : 'body'} color={done ? 'indigo' : 'muted'} style={styles.stepText}>{label}</Text>
        </View>
      ))}
    </View>
  );
}

/** Contenu, destinataire et lieux : utiles aux deux personnes. */
export function Details({ booking, showPhone }: { booking: BookingDetail; showPhone: boolean }) {
  const { trip, recipient_name, recipient_phone } = booking;
  return (
    <View style={styles.group}>
      <View style={styles.row}><Fact label="Contenu" value={booking.contents.map((c) => CONTENT_LABELS[c]).join(', ')} /></View>
      {booking.details ? <Text>{booking.details}</Text> : null}
      <ParcelPhotos paths={booking.photo_paths} />
      <View style={styles.row}><Fact label={`Remise à ${trip.route.origin}`} value={trip.pickup_place} /></View>
      <View style={styles.row}><Fact label={`Retrait à ${trip.route.destination}`} value={trip.dropoff_place} /></View>
      {recipient_name && (
        <View style={styles.row}>
          <Fact label="Destinataire" value={showPhone && recipient_phone ? `${recipient_name}, ${displayPhone(recipient_phone)}` : recipient_name} />
          {showPhone && recipient_phone && (
            <Button label="Appeler" look="outline" small onPress={() => void Linking.openURL(`tel:${recipient_phone}`).catch(() => undefined)} />
          )}
        </View>
      )}
    </View>
  );
}

const NOTES: Record<string, string> = { disputed: 'Problème signalé', refused: 'Raison du refus', resolved: 'Réponse de l’équipe' };
export function Notes({ booking }: { booking: BookingDetail }) {
  const notes = booking.events.filter((event) => event.note && NOTES[event.kind]);
  if (!notes.length) return null;
  return (
    <View style={styles.group}>
      {notes.map((event) => (
        <View key={event.id}>
          <Text kind="small" color="muted">{NOTES[event.kind]}</Text>
          <Text>{event.note}</Text>
        </View>
      ))}
    </View>
  );
}

/** Le code que l'expéditeur transmet au destinataire. */
export function CodeCard({ booking }: { booking: BookingDetail }) {
  const action = useAction();
  const name = booking.recipient_name ?? 'votre destinataire';
  const { origin } = booking.trip.route;
  const renew = async () => {
    if (await confirm('Créer un nouveau code ?', 'L’ancien ne marchera plus. Pensez à envoyer le nouveau.', 'Créer')) {
      await action.run(() => api.renewCode(booking.id));
    }
  };
  return (
    <View style={styles.code}>
      <Text color="white">Code de livraison</Text>
      <Text style={styles.digits} accessibilityLabel={`Code ${booking.code?.split('').join(' ')}`}>{booking.code}</Text>
      <Text kind="small" color="white">Envoyez-le à {name}. Le code est donné au voyageur seulement une fois le colis reçu.</Text>
      <Button label={`Envoyer le code à ${name}`} look="accent" onPress={() => void share(
        `Un colis part de ${origin} pour vous avec ${booking.trip.traveler.display_name}. Vérifiez-le à la remise, puis donnez ce code au voyageur : ${booking.code}. Ne le donnez jamais avant.`,
      ).catch(() => undefined)} />
      <Button label="Créer un nouveau code" look="link" textColor="white" disabled={action.busy} onPress={() => void renew()} />
      {action.error && <Text kind="label" color="pale" accessibilityRole="alert">{action.error}</Text>}
    </View>
  );
}

/** Le voyageur tape le code donné par le destinataire : c'est ce qui déclenche son paiement. */
export function CodeEntry({ booking }: { booking: BookingDetail }) {
  const [code, setCode] = useState('');
  const action = useAction();
  const check = async () => {
    let left: number | null = null;
    const sent = await action.run(async () => {
      const answer = await api.confirmDelivery(booking.id, code);
      if (!answer.ok) left = answer.attempts_left;
    });
    if (!sent || left === null) return;
    setCode('');
    action.fail(left ? `Code incorrect. Il vous reste ${plural(left, 'essai')}.` : 'Trop d’essais. Demandez à l’expéditeur de créer un nouveau code.');
  };
  return (
    <View style={styles.entry}>
      <Text kind="strong">Code donné par {booking.recipient_name ?? 'le destinataire'}</Text>
      <View style={styles.entryRow}>
        <TextInput accessibilityLabel="Code à 4 chiffres" value={code} onChangeText={(text) => setCode(text.replace(/\D/g, '').slice(0, 4))}
          inputMode="numeric" autoComplete="off" placeholder="0000" placeholderTextColor={colors.input} style={styles.entryInput} />
        <Button label="Valider" busy={action.busy} disabled={code.length < 4} onPress={() => void check()} />
      </View>
      <ErrorText>{action.error}</ErrorText>
      {api.demo && <Text kind="small" color="muted">Démo : le destinataire donne le code {api.demo.code(booking.id)}.</Text>}
    </View>
  );
}

export function Rating({ booking }: { booking: BookingDetail }) {
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  const action = useAction();
  const { display_name } = booking.trip.traveler;
  if (booking.stars) return <Notice title={`Colis remis, ${display_name} est payé`}>{`Vous avez donné la note de ${booking.stars} sur 5. Merci !`}</Notice>;
  return (
    <Notice title={`Colis remis, ${display_name} est payé`}>
      <Text>Notez le voyageur</Text>
      <Stars value={stars} onPick={setStars} />
      {stars > 0 && (
        <>
          <Field label="Votre avis (facultatif)" value={comment} onChangeText={setComment} multiline maxLength={500} hint="Il sera visible par tout le monde." />
          <Button label="Envoyer ma note" busy={action.busy} onPress={() => void action.run(() => api.rate(booking.id, stars, comment))} />
        </>
      )}
      <ErrorText>{action.error}</ErrorText>
    </Notice>
  );
}

type AskProps = { label: string; question: string; help?: string; button: string; optional?: boolean; work: (text: string) => Promise<void> };
/** Une action rare qui demande une explication : le champ ne s'ouvre que si on en a besoin. */
export function Ask({ label, question, help, button, optional = false, work }: AskProps) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const action = useAction();
  if (!open) return <Button label={label} look="danger" onPress={() => setOpen(true)} />;
  const send = () => action.run(async () => {
    if (!optional && text.trim().length < 5) throw new AppError('reason_required');
    await work(text);
  });
  return (
    <View style={styles.entry}>
      <Field label={question} value={text} onChangeText={setText} multiline maxLength={optional ? 300 : 1000} {...(help && { hint: help })} />
      <ErrorText>{action.error}</ErrorText>
      <Button label={button} look="outline" busy={action.busy} onPress={() => void send()} />
      <Button label="Fermer" look="link" onPress={() => setOpen(false)} />
    </View>
  );
}

export function Dispute({ booking }: { booking: BookingDetail }) {
  return (
    <Ask label="Signaler un problème" question="Que se passe-t-il ?" button="Demander de l’aide"
      help="Le paiement reste bloqué pendant que notre équipe examine la situation." work={(text) => api.openDispute(booking.id, text)} />
  );
}

export function WriteTo({ booking, name, senderId }: { booking: BookingDetail; name: string; senderId?: string }) {
  const action = useAction();
  return (
    <>
      <Button label={`Écrire à ${name}`} look="outline" busy={action.busy}
        onPress={() => void action.run(async () => router.push(`/chat/${await api.openConversation(booking.trip.id, senderId)}`))} />
      <ErrorText>{action.error}</ErrorText>
    </>
  );
}

export function CancelParcel({ booking, keepsFee }: { booking: BookingDetail; keepsFee: boolean }) {
  const action = useAction();
  const cancel = async () => {
    const text = keepsFee
      ? `Vous récupérez ${euros(booking.base_cents)} sur ${euros(booking.total_cents)}. Les frais de service ne sont pas remboursés.`
      : `Vous récupérez ${euros(booking.total_cents)}.`;
    if (await confirm('Annuler cet envoi ?', text, 'Annuler l’envoi')) await action.run(() => api.cancelBooking(booking.id));
  };
  return (
    <>
      <Button label="Annuler l’envoi" look="danger" disabled={action.busy} onPress={() => void cancel()} />
      <ErrorText>{action.error}</ErrorText>
    </>
  );
}

const styles = StyleSheet.create({
  group: { gap: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  step: { flexDirection: 'row', gap: 14 },
  rail: { alignItems: 'center' },
  thread: { flexGrow: 1, width: 4, minHeight: 18, backgroundColor: colors.card },
  stepText: { flex: 1, paddingTop: 2, paddingBottom: 14 },
  code: { gap: 10, padding: 18, borderRadius: 16, backgroundColor: colors.indigo },
  digits: { fontFamily: fonts.title, fontSize: 46, lineHeight: 52, letterSpacing: 6, color: colors.yellow },
  entry: { gap: 12, padding: 16, borderWidth: 2, borderStyle: 'dashed', borderColor: colors.indigo, borderRadius: 16 },
  entryRow: { flexDirection: 'row', gap: 10 },
  entryInput: {
    flex: 1, minWidth: 0, height: 54, paddingHorizontal: 14, borderWidth: 2, borderColor: colors.input, borderRadius: 12,
    color: colors.indigo, fontFamily: fonts.title, fontSize: 26, letterSpacing: 6,
  },
});
