import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import type { Trip } from '@/api/types';
import { shortDate } from '@/domain/dates';
import { euros, type Fees, quote } from '@/domain/money';
import { reputation } from '@/domain/parcel';
import { Avatar, Card } from '@/ui/layout';
import { Text } from '@/ui/text';
import { colors } from '@/ui/theme';

type Props = { trip: Trip; kg: number; fees: Fees; mine: boolean; cheapest: boolean };

export function TripCard({ trip, kg, fees, mine, cheapest }: Props) {
  const name = mine ? 'Votre annonce' : trip.traveler.display_name;
  const total = euros(quote(kg, trip.price_cents, fees).total);
  return (
    <Card
      onPress={() => router.push(`/trip/${trip.id}?kg=${kg}`)}
      label={`${name}, départ ${shortDate(trip.departure_date)}, ${total} pour ${kg} kg`}
    >
      <View style={styles.row}>
        <Avatar name={trip.traveler.display_name} />
        <View style={styles.grow}>
          <Text kind="strong">{name}</Text>
          <Text kind="small" color="muted">{reputation(trip.traveler)}</Text>
        </View>
        <View style={styles.price}>
          <Text kind="big">{euros(trip.price_cents)}</Text>
          <Text kind="note" color="muted">le kilo</Text>
        </View>
      </View>
      <View style={styles.facts}>
        <Text kind="small">Départ {shortDate(trip.departure_date)}</Text>
        <Text kind="small">{trip.kg_left} kg libres</Text>
      </View>
      <View style={styles.facts}>
        <Text kind="label">{kg} kg : {total}, frais compris</Text>
        {cheapest && <View style={styles.badge}><Text kind="note">Le moins cher</Text></View>}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  grow: { flex: 1 },
  price: { alignItems: 'flex-end' },
  facts: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  badge: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 12, backgroundColor: colors.yellow },
});
