import type { ReactElement } from 'react';
import type { PaymentSheet } from '@/api/types';
import { AppError } from '@/domain/errors';

/** Le paiement réel n'existe que dans l'application mobile. */
export const CheckoutProvider = ({ children }: { children: ReactElement }) => children;
export const openPaymentSheet: PaymentSheet = async () => { throw new AppError('payment_mobile_only'); };
export const isPaymentReturn = (_url: string) => false;
