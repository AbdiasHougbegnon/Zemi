import { Tabs } from 'expo-router/js-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useConversations } from '@/api/hooks';
import { Icon, type IconName } from '@/ui/icon';
import { colors, fonts } from '@/ui/theme';

const icon = (name: IconName) =>
  function TabIcon({ focused, color }: { focused: boolean; color: unknown }) {
    return <Icon name={name} size={26} color={String(color)} fill={focused ? colors.yellow : 'none'} />;
  };

export default function TabsLayout() {
  const { bottom } = useSafeAreaInsets();
  const unread = (useConversations().data ?? []).reduce((sum, c) => sum + c.unread, 0);
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.indigo,
        tabBarInactiveTintColor: colors.muted,
        tabBarLabelStyle: { fontFamily: fonts.semibold, fontSize: 13 },
        tabBarStyle: { height: 72 + bottom, paddingTop: 8, borderTopWidth: 2, borderColor: colors.line, backgroundColor: colors.white },
        tabBarBadgeStyle: { backgroundColor: colors.red, fontFamily: fonts.bold },
        tabBarHideOnKeyboard: true,
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Accueil', tabBarIcon: icon('home') }} />
      <Tabs.Screen name="travel" options={{ title: 'Je voyage', tabBarIcon: icon('travel') }} />
      <Tabs.Screen name="parcels" options={{ title: 'Mes colis', tabBarIcon: icon('parcels') }} />
      <Tabs.Screen name="messages" options={{ title: 'Messages', tabBarIcon: icon('chat'), ...(unread > 0 && { tabBarBadge: unread }) }} />
    </Tabs>
  );
}
