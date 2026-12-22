import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { Day } from '@/domain/dates';
import { AppError, messageFor } from '@/domain/errors';
import { api } from '.';
import { useSession } from './session';

// Le temps réel prévient des changements ; ces intervalles prennent le relais s'il est coupé.
const SOON = 8_000;
const SOMETIMES = 30_000;

export const useCatalog = () => useQuery({ queryKey: ['catalog'], queryFn: api.catalog, staleTime: 3_600_000 });

export const useSearch = (routeId: string, kg: number, from: Day, to: Day) =>
  useQuery({ queryKey: ['search', routeId, kg, from, to], queryFn: () => api.searchTrips(routeId, kg, from, to) });

export const useTrip = (id: string) => useQuery({ queryKey: ['trip', id], queryFn: () => api.trip(id) });

export const useReviews = (userId: string | undefined) =>
  useQuery({ queryKey: ['reviews', userId], queryFn: userId ? () => api.reviews(userId) : skipToken });

/** Les requêtes ci-dessous n'ont de sens qu'une fois connecté. */
function useMine<T>(key: unknown[], load: () => Promise<T>, refetchInterval: number) {
  const { me } = useSession();
  return useQuery({ queryKey: key, queryFn: me ? load : skipToken, refetchInterval });
}
export const useMyTrips = () => useMine(['my-trips'], api.myTrips, SOMETIMES);
export const useMyParcels = () => useMine(['my-parcels'], api.myParcels, SOMETIMES);
export const useTripParcels = (tripId?: string) => useMine(['trip-parcels', tripId], () => api.tripParcels(tripId), SOMETIMES);
export const useBooking = (id: string) => useMine(['booking', id], () => api.booking(id), SOON);
export const useConversations = () => useMine(['conversations'], api.conversations, SOMETIMES);
export const useConversation = (id: string) => useMine(['conversation', id], () => api.conversation(id), SOMETIMES);
export const useMessages = (id: string) => useMine(['messages', id], () => api.messages(id), SOON);
export const useBlocks = () => useMine(['blocks'], api.blocks, SOMETIMES);
export const useAdminBoard = () => useMine(['admin'], api.adminBoard, SOMETIMES);

export const usePhotoUrls = (paths: string[]) =>
  useQuery({ queryKey: ['photos', ...paths], queryFn: paths.length ? () => api.photoUrls(paths) : skipToken, staleTime: 3_000_000 });

/** Lance une action une seule fois à la fois, explique l'échec, puis actualise ce qui est affiché. */
export function useAction() {
  const client = useQueryClient();
  const running = useRef(false);
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });

  async function run(work: () => Promise<unknown>): Promise<boolean> {
    if (running.current) return false;
    running.current = true;
    setState({ busy: true, error: null });
    try {
      await work();
      setState({ busy: false, error: null });
      return true;
    } catch (error) {
      if (!(error instanceof AppError)) console.warn(error); // les refus attendus s'affichent déjà à l'écran
      setState({ busy: false, error: messageFor(error) });
      return false;
    } finally {
      running.current = false;
      void client.invalidateQueries();
    }
  }
  const fail = (error: string | null) => setState({ busy: false, error });
  /** Dès que la personne corrige un champ, l'erreur affichée n'a plus lieu d'être. */
  const clearing = <T>(change: (value: T) => void) => (value: T) => {
    if (state.error) fail(null);
    change(value);
  };
  return { ...state, run, fail, clearing };
}

/** L'heure, rafraîchie chaque seconde, pour les comptes à rebours. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}
