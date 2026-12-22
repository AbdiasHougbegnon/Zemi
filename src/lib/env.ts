/** Réglages publics, lus dans le fichier .env (voir .env.example). Sans eux, l'application est en démonstration. */
export const env = {
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ?? '',
  supabaseKey: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '',
  stripeKey: process.env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? '',
};
export const isLive = Boolean(env.supabaseUrl && env.supabaseKey);
