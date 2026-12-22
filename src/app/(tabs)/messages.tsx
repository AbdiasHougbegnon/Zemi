import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useConversations } from '@/api/hooks';
import { moment } from '@/domain/dates';
import { RequireAccount } from '@/features/gate';
import { Avatar, Card, Empty, Load, Screen } from '@/ui/layout';
import { Text } from '@/ui/text';
import { colors } from '@/ui/theme';

export default function Messages() {
  return (
    <Screen tab back={false} title="Messages">
      <RequireAccount why="Connectez-vous pour lire vos messages.">{() => <Conversations />}</RequireAccount>
    </Screen>
  );
}

function Conversations() {
  return (
    <Load query={useConversations()}>
      {(conversations) => conversations.length ? (
        <View style={styles.list}>
          {conversations.map((c) => (
            <Card key={c.id} onPress={() => router.push(`/chat/${c.id}`)} label={`${c.other_name}, ${c.last_body ?? ''}${c.unread ? ', non lu' : ''}`}>
              <View style={styles.row}>
                <Avatar name={c.other_name} />
                <View style={styles.grow}>
                  <View style={styles.row}>
                    <Text kind="strong" style={styles.grow}>{c.other_name}</Text>
                    {c.last_at && <Text kind="note" color="muted">{moment(c.last_at)}</Text>}
                  </View>
                  <Text kind={c.unread ? 'label' : 'body'} color={c.unread ? 'indigo' : 'muted'} numberOfLines={1}>{c.last_body}</Text>
                </View>
                {c.unread > 0 && <View style={styles.unread}><Text kind="note" color="white">{c.unread}</Text></View>}
              </View>
            </Card>
          ))}
        </View>
      ) : <Empty text="Aucun message. Écrivez à un voyageur depuis son annonce." />}
    </Load>
  );
}

const styles = StyleSheet.create({
  list: { gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  grow: { flex: 1 },
  unread: { minWidth: 24, height: 24, paddingHorizontal: 6, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.red },
});
