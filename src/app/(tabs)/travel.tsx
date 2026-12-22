import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useCatalog, useMyTrips, useTripParcels } from '@/api/hooks';
import type { Trip } from '@/api/types';
import { shortDate, today } from '@/domain/dates';
import { euros } from '@/domain/money';
import { plural } from '@/domain/parcel';
import { RequireAccount, useGate } from '@/features/gate';
import { Button } from '@/ui/controls';
import { Card, Load, Notice, Screen } from '@/ui/layout';
import { Text } from '@/ui/text';

export default function Travel() {
  const gate = useGate();
  const price = useCatalog().data?.routes[0]?.suggested_price_cents;
  return (
    <Screen tab back={false} title="Je voyage">
      <Notice title="Vendez les kilos libres de votre valise">
        {price ? `À ${euros(price)} le kilo, 10 kg vous rapportent ${euros(price * 10)}. Les frais de service sont payés par l’expéditeur.` : null}
      </Notice>
      <Button label="Publier un voyage" onPress={() => gate('/publish')} />
      <RequireAccount why="Connectez-vous pour retrouver vos annonces.">{() => <MyTrips />}</RequireAccount>
    </Screen>
  );
}

function MyTrips() {
  const parcels = useTripParcels().data ?? [];
  return (
    <Load query={useMyTrips()}>
      {(trips) => (
        <View style={styles.list}>
          {trips.length > 0 && <Text kind="big">Mes voyages</Text>}
          {trips.map((trip) => {
            const mine = parcels.filter((b) => b.trip.id === trip.id && b.status !== 'cancelled');
            return <TripRow key={trip.id} trip={trip} booked={mine.length} toCollect={mine.filter((b) => b.status === 'paid').length} />;
          })}
        </View>
      )}
    </Load>
  );
}

function TripRow({ trip, booked, toCollect }: { trip: Trip; booked: number; toCollect: number }) {
  const { origin, destination } = trip.route;
  const state = trip.status === 'cancelled' ? 'Annulé'
    : toCollect ? `${plural(toCollect, 'colis')} à récupérer`
      : trip.status === 'open' && trip.departure_date >= today() ? 'Annonce visible' : 'Annonce fermée';
  return (
    <Card onPress={() => router.push(`/trip/${trip.id}`)} label={`${origin} vers ${destination}, ${shortDate(trip.departure_date)}, ${state}`}>
      <View style={styles.row}>
        <Text kind="strong">{origin} → {destination}</Text>
        <Text kind="strong">{shortDate(trip.departure_date)}</Text>
      </View>
      <Text kind="small" color="muted">
        {booked ? `${plural(booked, 'colis')}, ` : ''}{trip.kg_left} kg libres sur {trip.kg_total}, à {euros(trip.price_cents)} le kilo
      </Text>
      <Text kind="label">{state}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  list: { gap: 12 },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 },
});
