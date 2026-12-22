import { type Href, router, useGlobalSearchParams, usePathname } from 'expo-router';
import type { ReactNode } from 'react';
import { useSession } from '@/api/session';
import type { Me } from '@/api/types';
import { Button } from '@/ui/controls';
import { Empty, Failed, Loading } from '@/ui/layout';

/** Va à l'écran voulu, en passant d'abord par la connexion si besoin. */
export function useGate() {
  const { me } = useSession();
  return (to: string) => router.push(me ? (to as Href) : { pathname: '/sign-in', params: { next: to } });
}

/** L'adresse de l'écran affiché, avec ses réglages (poids choisi, personne signalée…), pour y revenir après la connexion. */
function useHere(): string {
  const path = usePathname();
  const { id: _inPath, ...params } = useGlobalSearchParams<Record<string, string>>();
  const query = new URLSearchParams(params).toString();
  return query ? `${path}?${query}` : path;
}

/** N'affiche le contenu qu'à une personne inscrite. Sinon, explique pourquoi et propose de se connecter. */
export function RequireAccount({ why, children }: { why: string; children: (me: Me) => ReactNode }) {
  const { me, ready, error, retry } = useSession();
  const gate = useGate();
  const here = useHere();
  if (me) return children(me);
  if (!ready) return <Loading />;
  if (error) return <Failed error={error} onRetry={retry} />;
  return (
    <Empty text={why}>
      <Button label="Se connecter" onPress={() => gate(here)} />
    </Empty>
  );
}
