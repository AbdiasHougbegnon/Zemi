import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '@/api';
import { useAction } from '@/api/hooks';
import { REPORT_REASONS, type ReportReason } from '@/api/types';
import { AppError } from '@/domain/errors';
import { REASON_LABELS } from '@/domain/parcel';
import { RequireAccount } from '@/features/gate';
import { Button, Checkbox, Chips, Field } from '@/ui/controls';
import { Empty, ErrorText, goBack, Screen } from '@/ui/layout';
import { Text } from '@/ui/text';

export default function ReportPage() {
  const { target, name, booking, conversation } =
    useLocalSearchParams<{ target: string; name?: string; booking?: string; conversation?: string }>();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [block, setBlock] = useState(false);
  const [sent, setSent] = useState(false);
  const action = useAction();

  const send = async () => {
    const ok = await action.run(async () => {
      if (!reason) throw new AppError('motive_required');
      await api.report({ target_id: target, reason, details, booking_id: booking, conversation_id: conversation });
      if (block) await api.block(target);
    });
    if (ok) setSent(true);
  };

  return (
    <Screen title="Signaler" {...(name && { subtitle: name })}>
      <RequireAccount why="Connectez-vous pour envoyer un signalement.">
        {() => sent ? (
          <Empty text="Merci. Votre signalement est envoyé et reste confidentiel."><Button label="Fermer" onPress={goBack} /></Empty>
        ) : (
          <>
            <View style={styles.field}>
              <Text kind="label">Que s’est-il passé ?</Text>
              <Chips options={REPORT_REASONS.map((value) => ({ value, label: REASON_LABELS[value] }))} isOn={(value) => value === reason} onPick={setReason} />
            </View>
            <Field label="Précisions (facultatif)" value={details} onChangeText={setDetails} multiline maxLength={1000} />
            <Checkbox on={block} onChange={setBlock} label="Bloquer aussi cette personne. Vous ne verrez plus ses annonces ni ses messages." />
            <ErrorText>{action.error}</ErrorText>
            <Button label="Envoyer le signalement" busy={action.busy} onPress={() => void send()} />
          </>
        )}
      </RequireAccount>
    </Screen>
  );
}

const styles = StyleSheet.create({ field: { gap: 8 } });
