import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '@/api';
import { useAction, useAdminBoard, useMessages } from '@/api/hooks';
import type { Booking, FailedMoney, Report, ReportReason } from '@/api/types';
import { moment, shortDate } from '@/domain/dates';
import { euros } from '@/domain/money';
import { REASON_LABELS } from '@/domain/parcel';
import { RequireAccount } from '@/features/gate';
import { confirm } from '@/lib/confirm';
import { Button, Field } from '@/ui/controls';
import { Card, Empty, ErrorText, Load, Screen } from '@/ui/layout';
import { Text } from '@/ui/text';

export default function AdminPage() {
  return (
    <Screen title="Administration">
      <RequireAccount why="Connectez-vous pour continuer.">
        {(me) => me.is_admin ? <Board /> : <Empty text="Cette page est réservée à l’équipe." />}
      </RequireAccount>
    </Screen>
  );
}

function Board() {
  return (
    <Load query={useAdminBoard()}>
      {({ disputes, reports, money }) => (
        <>
          {disputes.length + reports.length + money.length === 0 && <Empty text="Rien à traiter." />}
          {disputes.length > 0 && <Text kind="big">Litiges ({disputes.length})</Text>}
          {disputes.map((booking) => <DisputeCard key={booking.id} booking={booking} />)}
          {money.length > 0 && <Text kind="big">Virements en échec ({money.length})</Text>}
          {money.map((job) => <MoneyCard key={job.id} job={job} />)}
          {reports.length > 0 && <Text kind="big">Signalements ({reports.length})</Text>}
          {reports.map((report) => <ReportCard key={report.id} report={report} />)}
        </>
      )}
    </Load>
  );
}

function DisputeCard({ booking }: { booking: Booking }) {
  const [note, setNote] = useState('');
  const action = useAction();
  const { trip, sender } = booking;
  const decide = async (outcome: 'refund' | 'pay' | 'resume', title: string, text: string) => {
    if (await confirm(title, text, 'Confirmer')) await action.run(() => api.resolveDispute(booking.id, outcome, note));
  };
  return (
    <Card>
      <Text kind="strong">{sender.display_name} et {trip.traveler.display_name}</Text>
      <Text kind="small" color="muted">
        {trip.route.origin} → {trip.route.destination}, {shortDate(trip.departure_date)}, {booking.kg} kg, {euros(booking.total_cents)}
      </Text>
      <Button label="Voir le colis et le motif" look="outline" small onPress={() => router.push(`/parcel/${booking.id}`)} />
      <Field label="Votre réponse, lue par les deux personnes" value={note} onChangeText={setNote} multiline maxLength={1000} />
      <ErrorText>{action.error}</ErrorText>
      <View style={styles.actions}>
        <Button label="Rembourser" small busy={action.busy}
          onPress={() => void decide('refund', 'Rembourser l’expéditeur ?', `${euros(booking.total_cents)} lui seront rendus. Le voyageur ne sera pas payé.`)} />
        <Button label="Payer le voyageur" small busy={action.busy}
          onPress={() => void decide('pay', 'Payer le voyageur ?', `${euros(booking.base_cents)} lui seront versés. L’expéditeur ne sera pas remboursé.`)} />
        <Button label="Reprendre" look="outline" small busy={action.busy}
          onPress={() => void decide('resume', 'Reprendre le trajet ?', 'Le colis revient à l’étape où il s’était arrêté.')} />
      </View>
    </Card>
  );
}

function MoneyCard({ job }: { job: FailedMoney }) {
  const action = useAction();
  return (
    <Card>
      <Text kind="strong">{job.kind === 'transfer' ? 'Virement au voyageur' : 'Remboursement'} de {euros(job.amount_cents)}</Text>
      <Text kind="small" color="muted">{job.last_error ?? 'Raison inconnue'}</Text>
      <ErrorText>{action.error}</ErrorText>
      <View style={styles.actions}>
        <Button label="Voir le colis" look="outline" small onPress={() => router.push(`/parcel/${job.booking_id}`)} />
        <Button label="Réessayer" small busy={action.busy} onPress={() => void action.run(() => api.retryMoney(job.id))} />
      </View>
    </Card>
  );
}

function ReportCard({ report }: { report: Report }) {
  const [reading, setReading] = useState(false);
  const action = useAction();
  const { target } = report;
  const suspend = async () => {
    if (!target || !(await confirm(`Suspendre ${target.display_name} ?`, 'Ses annonces seront fermées.', 'Suspendre'))) return;
    await action.run(async () => {
      await api.suspend(target.id, true);
      await api.closeReport(report.id);
    });
  };
  return (
    <Card>
      <Text kind="strong">{REASON_LABELS[report.reason as ReportReason] ?? 'Paiement contesté par la banque'}</Text>
      <Text kind="small" color="muted">{target?.display_name ?? 'Compte supprimé'}, {moment(report.created_at)}</Text>
      {report.details ? <Text>{report.details}</Text> : null}
      {reading && report.conversation_id && <ReportedMessages id={report.conversation_id} />}
      <ErrorText>{action.error}</ErrorText>
      <View style={styles.actions}>
        {report.booking_id && <Button label="Voir le colis" look="outline" small onPress={() => router.push(`/parcel/${report.booking_id}`)} />}
        {report.conversation_id && !reading && <Button label="Lire les messages" look="outline" small onPress={() => setReading(true)} />}
        {target && <Button label="Suspendre" look="danger" small disabled={action.busy} onPress={() => void suspend()} />}
        <Button label="Classer" small busy={action.busy} onPress={() => void action.run(() => api.closeReport(report.id))} />
      </View>
    </Card>
  );
}

function ReportedMessages({ id }: { id: string }) {
  return (
    <Load query={useMessages(id)}>
      {(messages) => (
        <View style={styles.messages}>
          {[...messages].reverse().map((message, _i, all) => (
            <Text key={message.id} kind="small">{message.author_id === all[0]?.author_id ? 'A' : 'B'} : {message.body}</Text>
          ))}
        </View>
      )}
    </Load>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  messages: { gap: 6 },
});
