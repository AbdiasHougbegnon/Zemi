import { Platform, Share } from 'react-native';

/** Ouvre le menu de partage du téléphone (WhatsApp, SMS…). */
export async function share(message: string): Promise<void> {
  if (Platform.OS !== 'web') {
    await Share.share({ message });
    return;
  }
  await navigator.clipboard.writeText(message);
  window.alert('Texte copié.');
}
