import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useCatalog } from '@/api/hooks';
import { euros, percent } from '@/domain/money';
import { Screen } from '@/ui/layout';
import { Text } from '@/ui/text';

const FORBIDDEN = [
  'Argent liquide, bijoux et objets de valeur',
  'Médicaments',
  'Batteries seules et batteries externes',
  'Produits inflammables, gaz et aérosols',
  'Armes, drogues et contrefaçons',
  'Denrées périssables',
  'Tout objet que le voyageur ne peut pas contrôler',
];

export default function Rules() {
  const settings = useCatalog().data?.settings;
  return (
    <Screen title="Règles d’envoi">
      <Rule title="Interdit dans un colis">
        {FORBIDDEN.map((item) => <Text key={item}>•  {item}</Text>)}
        <Text>La compagnie aérienne et la douane peuvent refuser d’autres objets.</Text>
      </Rule>
      <Rule title="À la remise">
        <Text>Le colis reste ouvert. Le voyageur contrôle tout devant vous, puis le ferme. Il peut refuser un objet ou le colis entier.</Text>
        <Text>Le voyageur est responsable de ce qu’il transporte. En cas de doute, il refuse.</Text>
      </Rule>
      <Rule title="À l’arrivée">
        <Text>Le destinataire vérifie le colis, puis donne le code à 4 chiffres au voyageur. C’est ce code qui déclenche le paiement du voyageur.</Text>
      </Rule>
      {settings && (
        <Rule title="Prix et annulation">
          <Text>
            Le voyageur fixe son prix au kilo et le reçoit en entier. L’expéditeur paie en plus {percent(settings.fee_bps)} de frais de service,
            avec un minimum de {euros(settings.fee_min_cents)}.
          </Text>
          <Text>
            Si vous annulez avant la remise, {settings.keep_fee_on_sender_cancel
              ? 'vous récupérez le prix du transport, mais pas les frais de service.' : 'vous récupérez la totalité.'}
          </Text>
          <Text>Si le voyageur annule ou refuse le colis, vous récupérez la totalité.</Text>
        </Rule>
      )}
      <Rule title="En cas de problème">
        <Text>Touchez « Signaler un problème » sur la page du colis avant de donner le code. L’argent reste bloqué pendant l’examen.</Text>
      </Rule>
    </Screen>
  );
}

function Rule({ title, children }: { title: string; children: ReactNode }) {
  return <View style={styles.rule}><Text kind="big">{title}</Text>{children}</View>;
}

const styles = StyleSheet.create({ rule: { gap: 8 } });
