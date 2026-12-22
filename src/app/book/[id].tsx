import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '@/api';
import { useAction, useCatalog, useTrip } from '@/api/hooks';
import { useSession } from '@/api/session';
import { type Catalog, type Content, CONTENTS, type Trip } from '@/api/types';
import { shortDate } from '@/domain/dates';
import { AppError } from '@/domain/errors';
import { euros, quote } from '@/domain/money';
import { CONTENT_LABELS } from '@/domain/parcel';
import { normalizePhone } from '@/domain/phone';
import { RequireAccount } from '@/features/gate';
import { PhotoPicker } from '@/features/photos';
import { Button, Checkbox, Chips, Field, Stepper } from '@/ui/controls';
import { Empty, ErrorText, Line, Load, Screen } from '@/ui/layout';
import { Text } from '@/ui/text';

export default function Book() {
  const { id, kg } = useLocalSearchParams<{ id: string; kg?: string }>();
  const trip = useTrip(id);
  const catalog = useCatalog();
  if (trip.data && catalog.data) return <Form trip={trip.data} settings={catalog.data.settings} wanted={Number(kg) || 5} />;
  return (
    <Screen title="Votre colis">
      <Load query={catalog}>
        {() => <Load query={trip}>{() => <Empty text="Ce voyage n’est plus disponible." />}</Load>}
      </Load>
    </Screen>
  );
}

function Form({ trip, settings, wanted }: { trip: Trip; settings: Catalog['settings']; wanted: number }) {
  const { destination, destination_prefix } = trip.route;
  const [chosen, setKg] = useState(wanted);
  const [contents, setContents] = useState<Content[]>([]);
  const [details, setDetails] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [declared, setDeclared] = useState(false);
  const uploaded = useRef(new Map<string, string>());
  const { me } = useSession();
  const action = useAction();
  const { clearing } = action;

  // Si d'autres réservent pendant la saisie, le poids suit ce qui reste.
  const kg = Math.max(1, Math.min(chosen, trip.kg_left));
  const { total } = quote(kg, trip.price_cents, settings);

  const submit = () => action.run(async () => {
    const recipient_phone = normalizePhone(phone, destination_prefix);
    if (!contents.length) throw new AppError('contents_invalid');
    if (!photos.length) throw new AppError('photo_required');
    if (name.trim().length < 2 || !recipient_phone) throw new AppError('recipient_invalid');
    if (!declared) throw new AppError('declaration_required');

    // En cas de nouvel essai, les photos déjà parties ne sont pas renvoyées.
    const photo_paths = await Promise.all(photos.map(async (uri) => {
      const path = uploaded.current.get(uri) ?? (await api.uploadPhoto(uri));
      uploaded.current.set(uri, path);
      return path;
    }));
    const booking = await api.createBooking({
      trip_id: trip.id, kg, contents, details, photo_paths, recipient_name: name, recipient_phone, declared, expected_total_cents: total,
    });
    router.replace(`/pay/${booking}`);
  });

  return (
    <Screen title="Votre colis" subtitle={`Avec ${trip.traveler.display_name}, ${shortDate(trip.departure_date)}`}
      footer={me && (
        <>
          <ErrorText>{action.error}</ErrorText>
          <Line label="Total, frais compris" value={euros(total)} big />
          <Button label="Continuer vers le paiement" busy={action.busy} onPress={() => void submit()} />
        </>
      )}>
      <RequireAccount why="Connectez-vous pour réserver des kilos.">
        {() => (
          <>
            <Stepper label="Poids" hint={`${trip.kg_left} kg libres`} value={kg} onChange={clearing(setKg)} min={1} max={Math.max(1, trip.kg_left)}
              format={(n) => `${n} kg`} less="Moins de kilos" more="Plus de kilos" />
            <View style={styles.field}>
              <Text kind="label">Contenu</Text>
              <Chips options={CONTENTS.map((value) => ({ value, label: CONTENT_LABELS[value] }))} isOn={(value) => contents.includes(value)}
                onPick={clearing((value) => setContents((list) => (list.includes(value) ? list.filter((c) => c !== value) : [...list, value])))} />
            </View>
            <Field label="Détails (facultatif)" value={details} onChangeText={setDetails} placeholder="3 robes, 2 paires de chaussures…" multiline maxLength={300} />
            <PhotoPicker photos={photos} onChange={clearing(setPhotos)} />
            <Field label={`Destinataire à ${destination}`} value={name} onChangeText={clearing(setName)} placeholder="Nom et prénom" maxLength={80} autoComplete="off" />
            <Field label="Son téléphone" value={phone} onChangeText={clearing(setPhone)} placeholder={destination_prefix === '+229' ? '01 55 55 55 55' : ''}
              keyboardType="phone-pad" autoComplete="off" hint={`L’indicatif ${destination_prefix} s’ajoute tout seul si vous ne le tapez pas.`} />
            <Checkbox on={declared} onChange={clearing(setDeclared)}
              label="Je certifie que le colis ne contient ni argent liquide, ni médicaments, ni batteries seules, ni produits interdits." />
            <Button label="Voir les objets interdits" look="link" onPress={() => router.push('/rules')} />
          </>
        )}
      </RequireAccount>
    </Screen>
  );
}

const styles = StyleSheet.create({ field: { gap: 8 } });
