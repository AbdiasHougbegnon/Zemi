import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import type { Booking } from '@/api/types';
import { shortDate } from '@/domain/dates';
import { isActive, progress, statusLabel } from '@/domain/parcel';
import { Card } from '@/ui/layout';
import { Text } from '@/ui/text';
import { colors } from '@/ui/theme';

/** Un colis dans une liste, vu par l'expéditeur ou par le voyageur. */
export function ParcelCard({ booking, as }: { booking: Booking; as: 'sender' | 'traveler' }) {
  const { trip } = booking;
  const title = as === 'sender' ? `Pour ${booking.recipient_name ?? 'le destinataire'}` : `De ${booking.sender.display_name}`;
  const status = statusLabel(booking, trip.route, as);
  return (
    <Card
      onPress={() => router.push(booking.status === 'pending_payment' ? `/pay/${booking.id}` : `/parcel/${booking.id}`)}
      label={`${title}, ${booking.kg} kg, ${status}`}
    >
      <View style={styles.head}>
        <Text kind="strong" style={styles.grow}>{title}</Text>
        <Text kind="strong">{booking.kg} kg</Text>
      </View>
      {as === 'sender' && (
        <Text kind="small" color="muted">Avec {trip.traveler.display_name}, {shortDate(trip.departure_date)}</Text>
      )}
      {isActive(booking.status) && booking.status !== 'pending_payment' && (
        <View style={styles.track}>
          <View style={[styles.bar, { width: `${progress(booking) * 100}%` }]} />
        </View>
      )}
      <Text kind="label">{status}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', gap: 12 },
  grow: { flex: 1 },
  track: { height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: colors.pale },
  bar: { height: 8, borderRadius: 4, backgroundColor: colors.indigo },
});
