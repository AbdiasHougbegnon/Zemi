import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useMyParcels } from '@/api/hooks';
import type { Booking } from '@/api/types';
import { isActive } from '@/domain/parcel';
import { RequireAccount } from '@/features/gate';
import { ParcelCard } from '@/features/parcel-card';
import { Button } from '@/ui/controls';
import { Empty, Load, Screen } from '@/ui/layout';
import { Text } from '@/ui/text';

const send = () => router.navigate('/');

export default function Parcels() {
  return (
    <Screen tab back={false} title="Mes colis">
      <RequireAccount why="Connectez-vous pour suivre vos colis.">{() => <MyParcels />}</RequireAccount>
    </Screen>
  );
}

function MyParcels() {
  return (
    <Load query={useMyParcels()}>
      {(parcels) => {
        if (!parcels.length) {
          return <Empty text="Aucun colis pour le moment."><Button label="Envoyer un colis" onPress={send} /></Empty>;
        }
        return (
          <>
            <Group title="En cours" parcels={parcels.filter((b) => isActive(b.status))} />
            <Group title="Terminés" parcels={parcels.filter((b) => !isActive(b.status))} />
            <Button label="Envoyer un autre colis" look="outline" onPress={send} />
          </>
        );
      }}
    </Load>
  );
}

function Group({ title, parcels }: { title: string; parcels: Booking[] }) {
  if (!parcels.length) return null;
  return (
    <View style={styles.group}>
      <Text kind="big">{title}</Text>
      {parcels.map((booking) => <ParcelCard key={booking.id} booking={booking} as="sender" />)}
    </View>
  );
}

const styles = StyleSheet.create({ group: { gap: 12 } });
