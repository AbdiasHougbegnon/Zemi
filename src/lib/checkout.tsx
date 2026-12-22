import { handleURLCallback, initPaymentSheet, PaymentSheetError, presentPaymentSheet, StripeProvider } from '@stripe/stripe-react-native';
import type { ReactElement } from 'react';
import type { PaymentSheet } from '@/api/types';
import { AppError } from '@/domain/errors';
import { colors } from '@/ui/theme';
import { env } from './env';

const RETURN_URL = 'zemi://stripe-redirect';

export function CheckoutProvider({ children }: { children: ReactElement }) {
  if (!env.stripeKey) return children;
  return (
    <StripeProvider publishableKey={env.stripeKey} merchantIdentifier="merchant.app.zemi.mobile" urlScheme="zemi">
      {children}
    </StripeProvider>
  );
}

/** Carte, Apple Pay et Google Pay. Les données de la carte vont directement chez Stripe. */
export const openPaymentSheet: PaymentSheet = async (clientSecret) => {
  const { error: setupError } = await initPaymentSheet({
    merchantDisplayName: 'Zémi',
    paymentIntentClientSecret: clientSecret,
    returnURL: RETURN_URL,
    applePay: { merchantCountryCode: 'FR' },
    googlePay: { merchantCountryCode: 'FR', testEnv: env.stripeKey.startsWith('pk_test') },
    appearance: { colors: { primary: colors.indigo } },
  });
  if (setupError) throw new AppError('payment_failed');
  const { error } = await presentPaymentSheet();
  if (!error) return true;
  if (error.code === PaymentSheetError.Canceled) return false;
  throw new AppError('payment_failed');
};

/** Vrai si ce lien est le retour d'une banque : Stripe s'en charge et l'écran ne change pas. */
export function isPaymentReturn(url: string): boolean {
  if (!url.includes('stripe-redirect')) return false;
  void handleURLCallback(url);
  return true;
}
