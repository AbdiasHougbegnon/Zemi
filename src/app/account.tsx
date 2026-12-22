import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '@/api';
import { useAction, useBlocks } from '@/api/hooks';
import type { Me } from '@/api/types';
import { displayPhone } from '@/domain/phone';
import { IdentityBlock, PayoutBlock, ProfileForm } from '@/features/account-blocks';
import { RequireAccount } from '@/features/gate';
import { confirm } from '@/lib/confirm';
import { forgetPush } from '@/lib/push';
import { Button } from '@/ui/controls';
import { Avatar, ErrorText, Notice, Screen } from '@/ui/layout';
import { Text } from '@/ui/text';

export default function AccountPage() {
  return (
    <Screen title="Mon compte">
      <RequireAccount why="Connectez-vous pour gérer votre compte.">{(me) => <Account me={me} />}</RequireAccount>
      <Button label="Règles d’envoi" look="link" onPress={() => router.push('/rules')} />
    </Screen>
  );
}

function Account({ me }: { me: Me }) {
  const { from } = useLocalSearchParams<{ from?: string }>();
  const [editing, setEditing] = useState(false);
  const blocks = useBlocks().data ?? [];
  const action = useAction();
  const { run } = action;

  // Retour de Stripe après une fermeture de l'application : on lui redemande où en est le dossier.
  useEffect(() => {
    if (from) void run(api.refreshAccount);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- une seule fois par retour
  }, [from]);

  const signOut = () => run(async () => {
    await forgetPush();
    await api.signOut();
    router.replace('/');
  });
  const remove = async () => {
    const sure = await confirm('Supprimer votre compte ?',
      'Vos annonces, vos messages et vos photos seront effacés. C’est définitif.', 'Supprimer mon compte');
    if (!sure) return;
    await run(async () => {
      await api.deleteAccount();
      router.replace('/');
    });
  };

  if (editing) return <ProfileForm me={me} onDone={() => setEditing(false)} />;
  return (
    <>
      {me.suspended && <Notice title="Compte suspendu">Vous ne pouvez plus publier ni réserver. Écrivez-nous pour en savoir plus.</Notice>}
      <View style={styles.person}>
        <Avatar name={me.display_name} size={64} />
        <View style={styles.grow}>
          <Text kind="big">{me.first_name} {me.last_name}</Text>
          <Text color="muted">{displayPhone(me.phone)}</Text>
        </View>
      </View>
      <Button label="Modifier" look="outline" onPress={() => setEditing(true)} />
      <View style={styles.group}>
        <Text kind="big">Pour vendre vos kilos</Text>
        <IdentityBlock me={me} />
        <PayoutBlock me={me} />
      </View>
      {blocks.length > 0 && (
        <View style={styles.group}>
          <Text kind="big">Personnes bloquées</Text>
          {blocks.map((person) => (
            <View key={person.id} style={styles.person}>
              <Text style={styles.grow}>{person.display_name}</Text>
              <Button label="Débloquer" look="outline" small disabled={action.busy} onPress={() => void run(() => api.unblock(person.id))} />
            </View>
          ))}
        </View>
      )}
      {me.is_admin && <Button label="Administration" look="outline" onPress={() => router.push('/admin')} />}
      <ErrorText>{action.error}</ErrorText>
      <Button label="Se déconnecter" look="outline" disabled={action.busy} onPress={() => void signOut()} />
      <Button label="Supprimer mon compte" look="danger" disabled={action.busy} onPress={() => void remove()} />
    </>
  );
}

const styles = StyleSheet.create({
  person: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  grow: { flex: 1 },
  group: { gap: 12 },
});
