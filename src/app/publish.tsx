import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '@/api';
import { useAction, useCatalog } from '@/api/hooks';
import type { Catalog, Me } from '@/api/types';
import { addDays, type Day, longDate, today } from '@/domain/dates';
import { AppError } from '@/domain/errors';
import { euros } from '@/domain/money';
import { IdentityBlock } from '@/features/account-blocks';
import { RequireAccount } from '@/features/gate';
import { askForPush } from '@/lib/push';
import { Calendar } from '@/ui/calendar';
import { Button, Checkbox, Chips, Field, Stepper } from '@/ui/controls';
import { Empty, ErrorText, Load, Screen } from '@/ui/layout';
import { Text } from '@/ui/text';
import { colors } from '@/ui/theme';

export default function Publish() {
  const catalog = useCatalog();
  return (
    <Screen title="Vendre mes kilos">
      <RequireAccount why="Connectez-vous pour publier votre voyage.">
        {(me) => <Load query={catalog}>{(data) => <Form me={me} catalog={data} />}</Load>}
      </RequireAccount>
    </Screen>
  );
}

function Form({ me, catalog: { routes, settings } }: { me: Me; catalog: Catalog }) {
  const [routeId, setRouteId] = useState(routes[0]?.id ?? '');
  const route = routes.find((r) => r.id === routeId);
  const [date, setDate] = useState<Day | null>(null);
  const [kg, setKg] = useState(10);
  const [chosen, setPrice] = useState<number | null>(null);
  const [pickup, setPickup] = useState('');
  const [dropoff, setDropoff] = useState('');
  const [declared, setDeclared] = useState(false);
  const action = useAction();
  const { clearing } = action;
  if (!route) return <Empty text="Aucun trajet n’est ouvert pour le moment." />;

  const price = Math.min(chosen ?? route.suggested_price_cents, route.max_price_cents);
  const advice = price > route.suggested_price_cents
    ? `Prix conseillé : ${euros(route.suggested_price_cents)}. Les annonces les moins chères passent en premier.`
    : 'Les annonces les moins chères passent en premier.';

  async function publish() {
    let trip = '';
    await action.run(async () => {
      if (!date) throw new AppError('date_invalid');
      if (pickup.trim().length < 3 || dropoff.trim().length < 3) throw new AppError('place_invalid');
      if (me.identity_status !== 'verified') throw new AppError('identity_required');
      trip = await api.publishTrip({
        route_id: routeId, departure_date: date, kg, price_cents: price, pickup_place: pickup, dropoff_place: dropoff,
      });
    });
    if (!trip) return;
    router.replace(`/trip/${trip}`);
    void askForPush();
  }

  return (
    <>
      {routes.length > 1 && (
        <Chips options={routes.map((r) => ({ value: r.id, label: `${r.origin}–${r.destination}` }))} isOn={(value) => value === routeId} onPick={setRouteId} />
      )}
      <View style={styles.field}>
        <Text kind="label">Date du vol de {route.origin} à {route.destination}</Text>
        <Calendar value={date} onChange={clearing(setDate)} min={today()} max={addDays(today(), settings.max_days_ahead)} />
        {date && <Text kind="small" color="muted">Départ {longDate(date)}</Text>}
      </View>
      <Stepper label="Kilos à vendre" value={kg} onChange={setKg} min={1} max={46} format={(n) => `${n} kg`} less="Moins de kilos" more="Plus de kilos" />
      <Stepper label="Prix au kilo" value={price} onChange={setPrice} min={100} max={route.max_price_cents} step={50} format={euros} less="Baisser le prix" more="Monter le prix" />
      <Text kind="small" color="muted" style={styles.advice}>{advice}</Text>
      <Field label={`Lieu de remise à ${route.origin}`} value={pickup} onChangeText={clearing(setPickup)} placeholder="Gare du Nord" maxLength={120}
        hint="Un lieu public, pas votre adresse : tout le monde peut le lire." />
      <Field label={`Lieu de retrait à ${route.destination}`} value={dropoff} onChangeText={clearing(setDropoff)} placeholder="Haie Vive" maxLength={120} />
      <IdentityBlock me={me} />
      <Checkbox on={declared} onChange={setDeclared}
        label="Je contrôle chaque colis avant de l’accepter. Je sais que j’en suis responsable à la douane." />
      <View style={styles.gain}>
        <Text style={styles.grow}>Vous gagnez jusqu’à</Text>
        <Text kind="title">{euros(kg * price)}</Text>
      </View>
      <ErrorText>{action.error}</ErrorText>
      <Button label="Publier mon annonce" busy={action.busy} disabled={!declared} onPress={() => void publish()} />
    </>
  );
}

const styles = StyleSheet.create({
  field: { gap: 8 },
  advice: { marginTop: -12 },
  gain: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 14, backgroundColor: colors.pale },
  grow: { flex: 1 },
});
