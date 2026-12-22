import * as WebBrowser from 'expo-web-browser';
import type { OpenPage } from '@/api/types';

/** Ouvre une page de Stripe par-dessus l'application, jusqu'au retour vers zemi://account. */
export const openPage: OpenPage = async (url) => {
  await WebBrowser.openAuthSessionAsync(url, 'zemi://account');
};
