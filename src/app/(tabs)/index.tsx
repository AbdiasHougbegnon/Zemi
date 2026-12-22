import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '@/api';
import { useCatalog, useSearch } from '@/api/hooks';
import type { Catalog } from '@/api/types';
import { addDays, type Month, monthName, monthsBetween, period, today } from '@/domain/dates';
import { euros, quote } from '@/domain/money';
import { useGate } from '@/features/gate';
import { Button, Chips, IconButton, Stepper } from '@/ui/controls';
import { Load } from '@/ui/layout';
import { Suitcase } from '@/ui/suitcase';
import { Text } from '@/ui/text';
import { colors } from '@/ui/theme';

const capital = (word: string) => word[0]!.toUpperCase() + word.slice(1);

export default function Home() {
  const { top } = useSafeAreaInsets();
  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={[styles.content, { paddingTop: top + 12 }]}>
        <View style={styles.head}>
          <Text kind="brand">Zémi</Text>
          {api.demo && <View style={styles.badge}><Text kind="note">Mode démo</Text></View>}
          <View style={styles.grow} />
          <IconButton icon="person" label="Mon compte" onPress={() => router.push('/account')} />
        </View>
        <Load query={useCatalog()}>{(catalog) => <Search catalog={catalog} />}</Load>
      </ScrollView>
    </View>
  );
}

function Search({ catalog: { routes, settings } }: { catalog: Catalog }) {
  const gate = useGate();
  const [routeId, setRouteId] = useState(routes[0]?.id ?? '');
  const [kg, setKg] = useState(5);
  const [month, setMonth] = useState<Month | ''>('');
  const { from, to } = period(month, settings.max_days_ahead);
  const best = useSearch(routeId, kg, from, to).data?.[0];
  const route = routes.find((r) => r.id === routeId);
  if (!route) return <Text style={styles.closed}>Aucun trajet n’est ouvert pour le moment.</Text>;

  const months = monthsBetween(today(), addDays(today(), settings.max_days_ahead));
  return (
    <>
      <Text kind="hero" style={styles.title}>Envoyer un colis de {route.origin} à {route.destination}</Text>
      <View style={styles.picture}>
        <Suitcase origin={route.origin} destination={route.destination} tag={`${kg} kg`} />
      </View>
      <View style={styles.panel}>
        {routes.length > 1 && (
          <Chips options={routes.map((r) => ({ value: r.id, label: `${r.origin}–${r.destination}` }))}
            isOn={(value) => value === routeId} onPick={setRouteId} />
        )}
        <Stepper label="Poids du colis" value={kg} onChange={setKg} min={1} max={30} format={(n) => `${n} kg`} less="Moins de kilos" more="Plus de kilos"
          {...(best && { hint: `Dès ${euros(quote(kg, best.price_cents, settings).total)}, frais compris` })} />
        <View style={styles.field}>
          <Text kind="label">Départ souhaité</Text>
          <Chips options={[{ value: '', label: 'Toutes les dates' }, ...months.map((m) => ({ value: m, label: capital(monthName(m)) }))]}
            isOn={(value) => value === month} onPick={setMonth} />
        </View>
        <Button label="Voir les voyageurs" onPress={() => router.push({ pathname: '/results', params: { route: routeId, kg, month } })} />
        <Button label="Je voyage, je vends mes kilos" look="link" onPress={() => gate('/publish')} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.yellow },
  content: { flexGrow: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 20, paddingRight: 12 },
  badge: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 12, backgroundColor: colors.white },
  grow: { flex: 1 },
  title: { marginTop: 10, paddingHorizontal: 20 },
  picture: { marginTop: -6, marginBottom: -14 },
  closed: { padding: 20 },
  panel: { flexGrow: 1, gap: 18, padding: 20, paddingBottom: 12, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: colors.white },
  field: { gap: 8 },
});
