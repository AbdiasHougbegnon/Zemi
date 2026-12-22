import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useCatalog, useSearch } from '@/api/hooks';
import { useSession } from '@/api/session';
import type { Catalog, Trip } from '@/api/types';
import { period } from '@/domain/dates';
import { plural } from '@/domain/parcel';
import { TripCard } from '@/features/trip-card';
import { Button, Chips } from '@/ui/controls';
import { Empty, Load, Screen } from '@/ui/layout';

const SORTS = [{ value: 'price', label: 'Prix' }, { value: 'date', label: 'Départ' }, { value: 'rating', label: 'Note' }] as const;
type Sort = (typeof SORTS)[number]['value'];

// Le serveur classe déjà par prix, puis par date : à égalité, cet ordre est gardé.
const compare: Record<Sort, (a: Trip, b: Trip) => number> = {
  price: () => 0,
  date: (a, b) => a.departure_date.localeCompare(b.departure_date),
  rating: (a, b) => (b.traveler.rating ?? 0) - (a.traveler.rating ?? 0),
};

export default function Results() {
  return <Load query={useCatalog()}>{(catalog) => <List catalog={catalog} />}</Load>;
}

function List({ catalog: { routes, settings } }: { catalog: Catalog }) {
  const params = useLocalSearchParams<{ route: string; kg: string; month?: string }>();
  const kg = Number(params.kg) || 5;
  const month = params.month ?? '';
  const route = routes.find((r) => r.id === params.route) ?? routes[0];
  const { from, to } = period(month, settings.max_days_ahead);
  const search = useSearch(route?.id ?? '', kg, from, to);
  const { userId } = useSession();
  const [sort, setSort] = useState<Sort>('price');
  if (!route) return <Screen title="Voyageurs"><Empty text="Aucun trajet n’est ouvert pour le moment." /></Screen>;

  const lowest = search.data?.[0]?.price_cents;
  return (
    <Screen title={`${route.origin} → ${route.destination}`}
      {...(search.data && { subtitle: `${plural(search.data.length, 'voyageur')} pour ${kg} kg` })}>
      <Load query={search}>
        {(trips) => trips.length ? (
          <>
            <Chips options={SORTS} isOn={(value) => value === sort} onPick={setSort} />
            {[...trips].sort(compare[sort]).map((trip) => (
              <TripCard key={trip.id} trip={trip} kg={kg} fees={settings} mine={trip.traveler.id === userId}
                cheapest={trips.length > 1 && trip.price_cents === lowest} />
            ))}
          </>
        ) : (
          <Empty text={month ? 'Aucun voyageur pour ce poids à ces dates.' : 'Aucun voyageur pour ce poids en ce moment. Essayez avec moins de kilos.'}>
            {month
              ? <Button label="Voir toutes les dates" look="outline" onPress={() => router.setParams({ month: '' })} />
              : <Button label="Changer le poids" look="outline" onPress={() => router.back()} />}
          </Empty>
        )}
      </Load>
    </Screen>
  );
}
