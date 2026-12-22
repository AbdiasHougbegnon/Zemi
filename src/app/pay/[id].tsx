import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { api } from '@/api';
import { useAction, useBooking, useCatalog, useNow } from '@/api/hooks';
import type { BookingDetail, Catalog } from '@/api/types';
import { countdown } from '@/domain/dates';
import { euros, francs, percent } from '@/domain/money';
import { RequireAccount } from '@/features/gate';
import { openPaymentSheet } from '@/lib/checkout';
import { confirm } from '@/lib/confirm';
import { askForPush } from '@/lib/push';
import { Button } from '@/ui/controls';
import { Empty, ErrorText, Line, Load, Notice, Screen } from '@/ui/layout';
import { Text } from '@/ui/text';

export default function PayPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const booking = useBooking(id);
  const catalog = useCatalog();
  if (booking.data && catalog.data) return <Pay booking={booking.data} settings={catalog.data.settings} />;
  return (
    <Screen title="Paiement">
      <RequireAccount why="Connectez-vous pour payer votre colis.">
        {() => <Load query={catalog}>{() => <Load query={booking}>{() => <Empty text="Ce colis est introuvable." />}</Load>}</Load>}
      </RequireAccount>
    </Screen>
  );
}

function Pay({ booking, settings }: { booking: BookingDetail; settings: Catalog['settings'] }) {
  const { trip } = booking;
  const action = useAction();
  const waiting = booking.status === 'pending_payment';
  const left = Date.parse(booking.hold_expires_at) - useNow(waiting);
  const total = euros(booking.total_cents);
  // Le minimum de 2 € s'applique aux petits colis : afficher « 5 % » serait alors faux.
  const isMinimum = booking.fee_cents > Math.round((booking.base_cents * settings.fee_bps) / 10_000);

  async function pay() {
    let paid = false;
    await action.run(async () => { paid = await api.payBooking(booking.id, openPaymentSheet); });
    if (!paid) return;
    router.replace(`/parcel/${booking.id}`);
    void askForPush();
  }
  async function cancel() {
    if (!(await confirm('Annuler cette réservation ?', 'Rien n’a été débité.', 'Annuler la réservation'))) return;
    if (await action.run(() => api.cancelBooking(booking.id))) router.replace('/parcels');
  }

  if (!waiting || left <= 0) {
    const paid = booking.paid_at !== null;
    return (
      <Screen title="Paiement">
        <Empty text={paid ? 'Ce colis est déjà payé.' : 'Le délai de paiement est dépassé. Rien n’a été débité.'}>
          {paid
            ? <Button label="Voir le colis" onPress={() => router.replace(`/parcel/${booking.id}`)} />
            : <Button label="Réserver à nouveau" onPress={() => router.replace(`/trip/${trip.id}?kg=${booking.kg}`)} />}
        </Empty>
      </Screen>
    );
  }
  return (
    <Screen title="Paiement" subtitle={`Vos ${booking.kg} kg sont réservés encore ${countdown(left)}`}
      footer={(
        <>
          <ErrorText>{action.error}</ErrorText>
          <Button label={`Payer ${total}`} busy={action.busy} onPress={() => void pay()} />
          <Text kind="note" color="muted" style={styles.center}>
            {api.demo ? 'Démo : aucun paiement réel.' : 'Carte, Apple Pay ou Google Pay, avec Stripe.'}
          </Text>
        </>
      )}>
      <View>
        <Text kind="amount">{total}</Text>
        <Text color="muted">soit environ {francs(booking.total_cents)}</Text>
      </View>
      <View style={styles.lines}>
        <Line label={`${booking.kg} kg à ${euros(booking.price_cents)}`} value={euros(booking.base_cents)} />
        <Line label={isMinimum ? 'Frais de service (minimum)' : `Frais de service (${percent(settings.fee_bps)})`} value={euros(booking.fee_cents)} />
        <Line label="Total" value={total} big />
      </View>
      <Notice title={`${trip.traveler.display_name} n’est pas payé tout de suite`}>
        {`Notre partenaire de paiement garde la somme jusqu’à la remise du colis à ${booking.recipient_name ?? 'votre destinataire'}.`}
      </Notice>
      <Button label="Annuler la réservation" look="danger" disabled={action.busy} onPress={() => void cancel()} />
    </Screen>
  );
}

const styles = StyleSheet.create({ lines: { gap: 10 }, center: { textAlign: 'center' } });
