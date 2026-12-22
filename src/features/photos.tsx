import { Image } from 'expo-image';
import { useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, View } from 'react-native';
import { usePhotoUrls } from '@/api/hooks';
import { pickPhotos } from '@/lib/photos';
import { Icon } from '@/ui/icon';
import { ErrorText } from '@/ui/layout';
import { Text } from '@/ui/text';
import { colors } from '@/ui/theme';

export const MAX_PHOTOS = 4;

function chooseSource(): Promise<'camera' | 'library' | null> {
  if (Platform.OS === 'web') return Promise.resolve('library');
  return new Promise((resolve) => {
    Alert.alert('Photos du contenu', 'Montrez tout ce que contient le colis.', [
      { text: 'Prendre une photo', onPress: () => resolve('camera') },
      { text: 'Choisir dans mes photos', onPress: () => resolve('library') },
      { text: 'Annuler', style: 'cancel', onPress: () => resolve(null) },
    ], { cancelable: true, onDismiss: () => resolve(null) });
  });
}

export function PhotoPicker({ photos, onChange }: { photos: string[]; onChange: (photos: string[]) => void }) {
  const [error, setError] = useState<string | null>(null);

  async function add() {
    setError(null);
    const source = await chooseSource();
    if (!source) return;
    try {
      const added = await pickPhotos(source, MAX_PHOTOS - photos.length);
      if (added) onChange([...photos, ...added].slice(0, MAX_PHOTOS));
      else setError('Autorisez l’appareil photo dans les réglages du téléphone, ou choisissez une photo existante.');
    } catch {
      setError('Cette photo n’a pas pu être lue. Essayez-en une autre.');
    }
  }

  return (
    <View style={styles.block}>
      <Text kind="label">Photos du contenu</Text>
      <View style={styles.tiles}>
        {photos.map((uri, i) => (
          <View key={uri}>
            <Image source={uri} style={styles.tile} accessibilityLabel={`Photo ${i + 1}`} />
            <Pressable accessibilityRole="button" accessibilityLabel={`Retirer la photo ${i + 1}`} hitSlop={8}
              onPress={() => onChange(photos.filter((other) => other !== uri))} style={styles.remove}>
              <Icon name="close" size={14} color={colors.white} width={3} />
            </Pressable>
          </View>
        ))}
        {photos.length < MAX_PHOTOS && (
          <Pressable accessibilityRole="button" accessibilityLabel="Ajouter une photo" onPress={() => void add()}
            style={({ pressed }) => [styles.tile, styles.add, pressed && { opacity: 0.6 }]}>
            <Text kind="note">Ajouter</Text>
          </Pressable>
        )}
      </View>
      <Text kind="small" color="muted">Une à quatre photos, colis ouvert.</Text>
      <ErrorText>{error}</ErrorText>
    </View>
  );
}

/** Photos déjà envoyées. Les liens expirent au bout d'une heure et sont redemandés. */
export function ParcelPhotos({ paths }: { paths: string[] }) {
  const urls = usePhotoUrls(paths);
  if (!urls.data?.length) return null;
  return (
    <View style={styles.tiles}>
      {urls.data.map((url, i) => (
        <Image key={paths[i] ?? url} source={{ uri: url, cacheKey: paths[i] ?? url }} style={styles.photo}
          accessibilityLabel={`Contenu du colis, photo ${i + 1}`} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: 8 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { width: 76, height: 76, borderRadius: 12, backgroundColor: colors.line },
  photo: { width: 104, height: 104, borderRadius: 12, backgroundColor: colors.line },
  add: {
    alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderStyle: 'dashed', borderColor: colors.indigo,
    backgroundColor: colors.white,
  },
  remove: {
    position: 'absolute', top: -6, right: -6, width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.indigo,
  },
});
