import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { api } from '@/api';
import { useAction, useReviews, useTrip, useTripParcels } from '@/api/hooks';
import { useSession } from '@/api/session';
import type { Booking, Trip } from '@/api/types';
import { longDate, shortDate, today } from '@/domain/dates';
import { euros } from '@/domain/money';
import { plural, reputation } from '@/domain/parcel';
import { PayoutBlock } from '@/features/account-blocks';
import { useGate } from '@/features/gate';
import { ParcelCard } from '@/features/parcel-card';
import { confirm } from '@/lib/confirm';
import { share } from '@/lib/share';
import { Button } from '@/ui/controls';
import { Avatar, Empty, ErrorText, Fact, Load, Notice, Screen } from '@/ui/layout';
import { Text } from '@/ui/text';

export default function TripPage() {
  const { id, kg } = useLocalSearchParams<{ id: string; kg?: string }>();
  const { userId } = useSession();
  const query = useTrip(id);
  if (!query.data) {
    return (
      <Screen title="Voyage">
        <Load query={query}>{() => <Empty text="Ce voyage n’est plus disponible." />}</Load>
      </Screen>
    );
  }
  return query.data.traveler.id === userId ? <MyTrip trip={query.data} /> : <Offer trip={query.data} kg={Number(kg) || 5} />;
}

function Facts({ trip }: { trip: Trip }) {
  return (
    <>
      <View style={styles.row}>
        <Fact label="Départ" value={shortDate(trip.departure_date)} />
        <Fact label="Kilos libres" value={`${trip.kg_left} kg`} />
        <Fact label="Prix au kilo" value={euros(trip.price_cents)} />
      </View>
      <View style={styles.row}><Fact label={`Remise du colis à ${trip.route.origin}`} value={trip.pickup_place} /></View>
      <View style={styles.row}><Fact label={`Retrait à ${trip.route.destination}`} value={trip.dropoff_place} /></View>
    </>
  );
}

/** Ce que voit un expéditeur. */
function Offer({ trip, kg }: { trip: Trip; kg: number }) {
  const gate = useGate();
  const { me } = useSession();
  const action = useAction();
  const reviews = useReviews(trip.traveler.id);
  const open = trip.status === 'open' && trip.kg_left > 0 && trip.departure_date >= today();

  const write = () => {
    if (!me) return gate(`/trip/${trip.id}?kg=${kg}`);
    return void action.run(async () => router.push(`/chat/${await api.openConversation(trip.id)}`));
  };

  return (
    <Screen title={`${trip.route.origin} → ${trip.route.destination}`} subtitle={`Départ ${longDate(trip.departure_date)}`}
      footer={open ? (
        <View style={styles.actions}>
          <Button label="Écrire" look="outline" busy={action.busy} onPress={write} />
          <Button label="Réserver des kilos" style={styles.grow} onPress={() => gate(`/book/${trip.id}?kg=${Math.min(kg, trip.kg_left)}`)} />
        </View>
      ) : <Text>Ce voyage n’accepte plus de colis.</Text>}>
      <View style={styles.person}>
        <Avatar name={trip.traveler.display_name} size={64} />
        <View style={styles.grow}>
          <Text kind="big">{trip.traveler.display_name}</Text>
          <Text kind="small" color="muted">{reputation(trip.traveler)}</Text>
          {trip.traveler.deliveries > 0 && <Text kind="small" color="muted">{plural(trip.traveler.deliveries, 'colis livré')}</Text>}
        </View>
      </View>
      <ErrorText>{action.error}</ErrorText>
      <Facts trip={trip} />
      <Notice title="Colis ouvert à la remise">
        Le voyageur contrôle le contenu devant vous. Il peut refuser un objet, et vous êtes alors remboursé.
      </Notice>
      {reviews.data?.length ? (
        <View style={styles.reviews}>
          <Text kind="big">Avis</Text>
          {reviews.data.map((review) => (
            <View key={review.booking_id}>
              <Text kind="label">{review.stars} sur 5</Text>
              {review.comment ? <Text>{review.comment}</Text> : null}
            </View>
          ))}
        </View>
      ) : null}
      <View>
        <Button label="Voir les objets interdits" look="link" onPress={() => router.push('/rules')} />
        <Button label="Signaler ce voyageur" look="link"
          onPress={() => gate(`/report?target=${trip.traveler.id}&name=${encodeURIComponent(trip.traveler.display_name)}`)} />
      </View>
    </Screen>
  );
}

const count = (parcels: Booking[], ...status: Booking['status'][]) => parcels.filter((b) => status.includes(b.status)).length;

/** Ce que voit le voyageur sur sa propre annonce. */
function MyTrip({ trip }: { trip: Trip }) {
  const { me } = useSession();
  const query = useTripParcels(trip.id);
  const action = useAction();
  const { origin, destination } = trip.route;
  const parcels = (query.data ?? []).filter((b) => b.status !== 'cancelled');

  const isFlightDay = today() >= trip.departure_date || Boolean(api.demo);
  const ready = count(parcels, 'handed_over');
  const waiting = count(parcels, 'paid');
  const flying = count(parcels, 'in_transit');
  const engaged = parcels.length - waiting;
  const earned = parcels.reduce((sum, b) => sum + b.base_cents, 0);
  const past = trip.departure_date < today();

  const depart = async () => {
    const left = waiting ? ` Attention, il reste ${plural(waiting, 'colis')} à récupérer.` : '';
    if (await confirm('Vol parti ?', `Les expéditeurs seront prévenus.${left}`, 'Confirmer')) {
      await action.run(() => api.advanceTrip(trip.id, 'in_transit'));
    }
  };
  const cancel = async () => {
    const text = waiting ? 'Les expéditeurs seront remboursés en totalité.' : 'Votre annonce disparaîtra.';
    if (await confirm('Annuler ce voyage ?', text, 'Annuler le voyage')) await action.run(() => api.cancelTrip(trip.id));
  };

  const status = {
    cancelled: 'Vous avez annulé ce voyage.',
    closed: 'Votre annonce n’accepte plus de nouveaux colis.',
    open: past ? 'Ce voyage est passé.' : 'C’est votre annonce. Elle est visible par les expéditeurs.',
  }[trip.status];

  return (
    <Screen title={`${origin} → ${destination}`} subtitle={`Départ ${longDate(trip.departure_date)}`}>
      <Notice>{status}</Notice>
      <Facts trip={trip} />
      <Load query={query}>
        {() => (
          <View style={styles.list}>
            <Text kind="big">{parcels.length ? `Colis réservés (${parcels.length})` : 'Aucun colis réservé'}</Text>
            {parcels.map((booking) => <ParcelCard key={booking.id} booking={booking} as="traveler" />)}
          </View>
        )}
      </Load>
      {earned > 0 && me ? (
        <View style={styles.list}>
          <View style={styles.row}><Fact label="Vos gains sur ce voyage" value={euros(earned)} /></View>
          <PayoutBlock me={me} />
        </View>
      ) : null}
      <ErrorText>{action.error}</ErrorText>
      <View style={styles.list}>
        {ready > 0 && (isFlightDay
          ? <Button label="Mon vol est parti" busy={action.busy} onPress={() => void depart()} />
          : <Text>Le jour du vol, confirmez ici votre départ.</Text>)}
        {flying > 0 && (
          <Button label={`Je suis arrivé à ${destination}`} busy={action.busy} onPress={() => void action.run(() => api.advanceTrip(trip.id, 'arrived'))} />
        )}
        {trip.status === 'open' && !past && (
          <>
            <Button label="Partager mon annonce" look="outline" onPress={() => void share(
              `Je pars de ${origin} à ${destination} le ${longDate(trip.departure_date)}. Il me reste ${trip.kg_left} kg à ${euros(trip.price_cents)} le kilo. Réservez dans l’application Zémi.`,
            ).catch(() => undefined)} />
            <Button label="Ne plus accepter de colis" look="link" disabled={action.busy} onPress={() => void action.run(() => api.closeTrip(trip.id))} />
          </>
        )}
        {trip.status !== 'cancelled' && engaged === 0 && !past && (
          <Button label="Annuler mon voyage" look="danger" disabled={action.busy} onPress={() => void cancel()} />
        )}
        {api.demo && trip.status === 'open' && (
          <Button label="Démo : simuler une réservation" look="soft" busy={action.busy} onPress={() => void action.run(() => api.demo!.reserve(trip.id))} />
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 16 },
  actions: { flexDirection: 'row', gap: 10 },
  grow: { flex: 1 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  reviews: { gap: 12 },
  list: { gap: 12 },
});
