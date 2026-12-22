import { router } from 'expo-router';
import { Button } from '@/ui/controls';
import { Empty, Screen } from '@/ui/layout';

export default function NotFound() {
  return (
    <Screen title="Page introuvable">
      <Empty text="Ce lien ne mène nulle part.">
        <Button label="Aller à l’accueil" onPress={() => router.replace('/')} />
      </Empty>
    </Screen>
  );
}
