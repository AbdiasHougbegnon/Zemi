import { Figtree_400Regular } from '@expo-google-fonts/figtree/400Regular';
import { Figtree_600SemiBold } from '@expo-google-fonts/figtree/600SemiBold';
import { Figtree_700Bold } from '@expo-google-fonts/figtree/700Bold';
import { Gabarito_700Bold } from '@expo-google-fonts/gabarito/700Bold';
import { Gabarito_800ExtraBold } from '@expo-google-fonts/gabarito/800ExtraBold';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import { type ErrorBoundaryProps, SplashScreen, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { SessionProvider, useSession } from '@/api/session';
import { AppError } from '@/domain/errors';
import { CheckoutProvider } from '@/lib/checkout';
import { usePush } from '@/lib/push';
import { Button } from '@/ui/controls';
import { Empty } from '@/ui/layout';
import { colors } from '@/ui/theme';

void SplashScreen.preventAutoHideAsync();

const client = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      // Un refus du serveur ne changera pas en insistant ; une coupure de réseau, si.
      retry: (count, error) => count < 2 && !(error instanceof AppError && error.code !== 'network'),
    },
  },
});

// Au retour dans l'application, les données affichées se mettent à jour.
if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => focusManager.setFocused(state === 'active'));
}

export default function RootLayout() {
  const [loaded, error] = useFonts({
    Figtree_400Regular, Figtree_600SemiBold, Figtree_700Bold, Gabarito_700Bold, Gabarito_800ExtraBold,
  });
  const ready = loaded || Boolean(error); // sans les polices, celles du téléphone conviennent
  useEffect(() => {
    if (ready) SplashScreen.hide();
  }, [ready]);
  if (!ready) return null;

  return (
    <QueryClientProvider client={client}>
      <SessionProvider>
        <CheckoutProvider>
          <Screens />
        </CheckoutProvider>
      </SessionProvider>
    </QueryClientProvider>
  );
}

function Screens() {
  usePush(useSession().userId);
  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.white } }} />
    </>
  );
}

export function ErrorBoundary({ retry }: ErrorBoundaryProps) {
  return (
    <Empty text="Un problème est survenu. Vos colis et vos paiements ne sont pas touchés.">
      <Button label="Réessayer" onPress={() => void retry()} />
    </Empty>
  );
}
