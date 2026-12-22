import type { UseQueryResult } from '@tanstack/react-query';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { type ReactNode, useState } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Pressable, RefreshControl, ScrollView, type StyleProp, StyleSheet, View, type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { messageFor } from '@/domain/errors';
import { initials } from '@/domain/parcel';
import { Button, IconButton } from './controls';
import { Text } from './text';
import { colors } from './theme';

export function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

type HeaderProps = { title: string; subtitle?: string; back?: boolean; right?: ReactNode; children?: ReactNode };
/** Bandeau jaune. Sans flèche de retour, c'est un écran principal : le titre est plus grand. */
export function Header({ title, subtitle, back = true, right, children }: HeaderProps) {
  const { top } = useSafeAreaInsets();
  return (
    <View style={[styles.header, { paddingTop: top + (back ? 10 : 20) }, !back && styles.mainHeader]}>
      <View style={styles.headerRow}>
        {back && <IconButton icon="back" label="Retour" onPress={goBack} />}
        <View style={styles.grow}>
          <Text kind={back ? 'header' : 'title'}>{title}</Text>
          {subtitle ? <Text kind="small">{subtitle}</Text> : null}
        </View>
        {right}
      </View>
      {children}
    </View>
  );
}

type ScreenProps = HeaderProps & {
  /** Zone fixe du bas, pour l'action principale. */
  footer?: ReactNode;
  /** Remplace le bandeau standard. */
  header?: ReactNode;
  content?: ReactNode;
  /** Dans un onglet, la barre du bas gère déjà la marge de l'écran. */
  tab?: boolean;
};

export function Screen({ footer, header, content, children, tab = false, ...headerProps }: ScreenProps) {
  const { bottom } = useSafeAreaInsets();
  const refresh = useRefresh();
  const margin = tab ? 0 : bottom;
  return (
    <KeyboardAvoidingView behavior="padding" style={styles.screen}>
      {header ?? <Header {...headerProps} />}
      {content ?? (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl {...refresh} tintColor={colors.indigo} colors={[colors.indigo]} />}
          contentContainerStyle={[styles.content, !footer && { paddingBottom: 24 + margin }]}
        >
          {children}
        </ScrollView>
      )}
      {footer ? <View style={[styles.footer, { paddingBottom: 14 + margin }]}>{footer}</View> : null}
    </KeyboardAvoidingView>
  );
}

/** Tirer vers le bas pour actualiser. */
export function useRefresh() {
  const client = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = async () => {
    setRefreshing(true);
    await client.invalidateQueries();
    setRefreshing(false);
  };
  return { refreshing, onRefresh };
}

/** Affiche l'attente, la panne avec un bouton pour réessayer, puis les données. */
export function Load<T>({ query, children }: { query: UseQueryResult<T>; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return children(query.data);
  if (query.error) return <Failed error={query.error} onRetry={() => void query.refetch()} />;
  return <Loading />;
}

export function Loading() {
  return <View style={styles.center}><ActivityIndicator size="large" color={colors.indigo} accessibilityLabel="Chargement" /></View>;
}

export function Failed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <Empty text={messageFor(error)}>
      <Button label="Réessayer" look="outline" small onPress={onRetry} />
    </Empty>
  );
}

/** Rien à montrer : une phrase, et de quoi avancer. */
export function Empty({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <View style={styles.center}>
      <Text style={styles.centerText}>{text}</Text>
      {children}
    </View>
  );
}

export function Notice({ title, children, style }: { title?: string; children?: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.notice, style]}>
      {title ? <Text kind="strong">{title}</Text> : null}
      {typeof children === 'string' ? <Text>{children}</Text> : children}
    </View>
  );
}

export function Card({ children, onPress, label }: { children: ReactNode; onPress?: () => void; label?: string }) {
  if (!onPress) return <View style={styles.card}>{children}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && { backgroundColor: colors.selected }]}>
      {children}
    </Pressable>
  );
}

export function Avatar({ name, size = 44 }: { name: string; size?: number }) {
  return (
    <View aria-hidden style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }]}>
      <Text kind="strong" color="yellow" style={{ fontSize: size * 0.36, lineHeight: size * 0.5 }}>{initials(name)}</Text>
    </View>
  );
}

export function ErrorText({ children }: { children: string | null }) {
  if (!children) return null;
  return <Text kind="label" color="error" accessibilityRole="alert" accessibilityLiveRegion="assertive">{children}</Text>;
}

/** Une ligne « intitulé … valeur ». */
export function Line({ label, value, big = false }: { label: string; value: string; big?: boolean }) {
  return (
    <View style={styles.line}>
      <Text style={styles.grow}>{label}</Text>
      <Text kind={big ? 'big' : 'strong'}>{value}</Text>
    </View>
  );
}

/** Une information : petit intitulé au-dessus, valeur en gras. */
export function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.grow}>
      <Text kind="small" color="muted">{label}</Text>
      <Text kind="strong">{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.white },
  header: { paddingLeft: 8, paddingRight: 20, paddingBottom: 14, backgroundColor: colors.yellow },
  mainHeader: { paddingLeft: 20, paddingBottom: 18 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44 },
  content: { padding: 20, gap: 20 },
  footer: { paddingTop: 12, paddingHorizontal: 20, gap: 10, borderTopWidth: 2, borderColor: colors.line, backgroundColor: colors.white },
  center: { flexGrow: 1, minHeight: 200, padding: 24, gap: 16, alignItems: 'center', justifyContent: 'center' },
  centerText: { textAlign: 'center' },
  notice: { padding: 16, borderRadius: 14, gap: 6, backgroundColor: colors.pale },
  card: { padding: 16, gap: 10, borderWidth: 2, borderColor: colors.card, borderRadius: 16, backgroundColor: colors.white },
  avatar: { backgroundColor: colors.indigo, alignItems: 'center', justifyContent: 'center' },
  line: { flexDirection: 'row', alignItems: 'baseline', gap: 12 },
  grow: { flex: 1 },
});
