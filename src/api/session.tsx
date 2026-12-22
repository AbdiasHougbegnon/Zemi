import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, use, useEffect, useState } from 'react';
import { api } from '.';
import type { Me } from './types';

type Session = {
  userId: string | null;
  /** null : pas connecté, ou inscription à terminer. */
  me: Me | null;
  ready: boolean;
  /** Le compte n'a pas pu être chargé, par exemple sans réseau. */
  error: unknown;
  retry: () => void;
};
const SessionContext = createContext<Session>({ userId: null, me: null, ready: false, error: null, retry: () => undefined });
export const useSession = () => use(SessionContext);

export function SessionProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  const me = useQuery({ queryKey: ['me', userId], queryFn: api.me, enabled: Boolean(userId) });

  useEffect(() => {
    let previous: string | null | undefined;
    return api.onUser((next) => {
      // Rien de ce qu'a vu le compte précédent ne doit rester à l'écran.
      if (previous !== undefined && previous !== next) client.removeQueries({ predicate: (q) => q.queryKey[0] !== 'catalog' });
      previous = next;
      setUserId(next);
    });
  }, [client]);

  useEffect(() => {
    if (!userId) return;
    return api.watch(userId, () => void client.invalidateQueries());
  }, [client, userId]);

  const session: Session = {
    userId: userId ?? null,
    me: (userId && me.data) || null,
    ready: userId === null || (userId !== undefined && !me.isPending),
    error: me.data === undefined ? me.error : null,
    retry: () => void me.refetch(),
  };
  return <SessionContext value={session}>{children}</SessionContext>;
}
