import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { api } from '@/api';

const projectId: string | undefined = Constants.expoConfig?.extra?.eas?.projectId;
// Expo Go ne reçoit pas les notifications à distance sur Android, et il faut un projet EAS pour en envoyer.
const available = Boolean(projectId) && !isRunningInExpoGo() && !api.demo;

let current: string | null = null;

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

async function register() {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('colis', { name: 'Colis et messages', importance: Notifications.AndroidImportance.HIGH });
  }
  const { data } = await Notifications.getExpoPushTokenAsync({ projectId: projectId! });
  await api.savePushToken(data);
  current = data;
}

/** À appeler quand la personne attend une suite (colis payé, voyage publié) : elle comprend alors la demande. */
export async function askForPush(): Promise<void> {
  if (!available) return;
  try {
    const { status } = await Notifications.requestPermissionsAsync();
    if (status === 'granted') await register();
  } catch (error) {
    console.warn('Notifications indisponibles', error); // l'application fonctionne sans
  }
}

/** À la déconnexion, ce téléphone ne doit plus recevoir les messages du compte. */
export async function forgetPush(): Promise<void> {
  if (current) await api.dropPushToken(current).catch(() => undefined);
  current = null;
}

/** Réinscrit le téléphone au démarrage et ouvre l'écran voulu quand on touche une notification. */
export function usePush(userId: string | null) {
  const response = Notifications.useLastNotificationResponse();

  useEffect(() => {
    if (!userId || !available) return;
    Notifications.getPermissionsAsync()
      .then(({ status }) => (status === 'granted' ? register() : undefined))
      .catch((error) => console.warn('Notifications indisponibles', error));
  }, [userId]);

  useEffect(() => {
    const url = response?.notification.request.content.data?.url;
    if (!userId || typeof url !== 'string' || !/^\/(parcel|trip|chat|account|publish|admin)\b/.test(url)) return;
    Notifications.clearLastNotificationResponse();
    router.push(url as '/account');
  }, [response, userId]);
}
