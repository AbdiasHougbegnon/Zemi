import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, StyleSheet, TextInput, View } from 'react-native';
import { api } from '@/api';
import { useAction, useConversation, useMessages } from '@/api/hooks';
import type { Conversation, Me, Message } from '@/api/types';
import { moment, shortDate } from '@/domain/dates';
import { RequireAccount } from '@/features/gate';
import { Button } from '@/ui/controls';
import { Empty, ErrorText, Load, Screen } from '@/ui/layout';
import { Text } from '@/ui/text';
import { colors, fonts } from '@/ui/theme';

export default function ChatPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const conversation = useConversation(id).data;
  return (
    <Screen
      title={conversation?.other_name ?? 'Message'}
      {...(conversation && {
        subtitle: `${conversation.origin} → ${conversation.destination}, ${shortDate(conversation.departure_date)}`,
        footer: <Composer conversation={conversation} />,
      })}
      right={conversation && (
        <Button label="Signaler" look="link" onPress={() => router.push(
          `/report?target=${conversation.other_id}&name=${encodeURIComponent(conversation.other_name)}&conversation=${conversation.id}`,
        )} />
      )}
      content={(
        <RequireAccount why="Connectez-vous pour lire vos messages.">
          {(me) => <Thread id={id} me={me} unread={conversation?.unread ?? 0} />}
        </RequireAccount>
      )}
    />
  );
}

function Thread({ id, me, unread }: { id: string; me: Me; unread: number }) {
  const action = useAction();
  const { run } = action;
  useEffect(() => {
    if (unread > 0) void run(() => api.markRead(id));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- « run » change à chaque affichage
  }, [id, unread]);

  return (
    <Load query={useMessages(id)}>
      {(messages) => (
        <FlatList
          inverted={messages.length > 0}
          data={messages}
          keyExtractor={(message) => String(message.id)}
          renderItem={({ item }) => <Bubble message={item} mine={item.author_id === me.id} />}
          ListEmptyComponent={<Empty text="Posez votre première question sur le colis, le lieu ou l’heure de remise." />}
          // La liste est inversée : son pied s'affiche tout en haut.
          ListFooterComponent={<Text kind="note" color="muted" style={styles.tip}>Gardez vos échanges et vos paiements dans l’application.</Text>}
          contentContainerStyle={styles.thread}
          keyboardShouldPersistTaps="handled"
        />
      )}
    </Load>
  );
}

function Bubble({ message, mine }: { message: Message; mine: boolean }) {
  return (
    <View style={[styles.bubble, mine ? styles.mine : styles.other]}>
      <Text color={mine ? 'white' : 'indigo'} selectable>{message.body}</Text>
      <Text kind="note" color={mine ? 'pale' : 'muted'} style={styles.time}>{moment(message.created_at)}</Text>
    </View>
  );
}

function Composer({ conversation }: { conversation: Conversation }) {
  const [body, setBody] = useState('');
  const action = useAction();
  if (conversation.blocked) return <Text>Vous ne pouvez plus échanger avec cette personne.</Text>;

  const send = async () => {
    if (await action.run(() => api.sendMessage(conversation.id, body))) setBody('');
  };
  return (
    <>
      <ErrorText>{action.error}</ErrorText>
      <View style={styles.composer}>
        <TextInput accessibilityLabel="Votre message" placeholder="Votre message" placeholderTextColor={colors.muted}
          value={body} onChangeText={setBody} multiline maxLength={2000} style={styles.input} />
        <Button label="Envoyer" small busy={action.busy} disabled={!body.trim()} onPress={() => void send()} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  thread: { flexGrow: 1, padding: 20, gap: 10 },
  tip: { textAlign: 'center' },
  bubble: { maxWidth: 280, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 18 },
  mine: { alignSelf: 'flex-end', borderBottomRightRadius: 4, backgroundColor: colors.indigo },
  other: { alignSelf: 'flex-start', borderBottomLeftRadius: 4, backgroundColor: colors.pale },
  time: { alignSelf: 'flex-end' },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 10 },
  input: {
    flex: 1, minHeight: 48, maxHeight: 130, paddingHorizontal: 14, paddingVertical: 12, borderWidth: 2, borderColor: colors.input, borderRadius: 14,
    color: colors.indigo, fontFamily: fonts.regular, fontSize: 16,
  },
});
