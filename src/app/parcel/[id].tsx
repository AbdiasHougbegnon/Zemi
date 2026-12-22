import { router, useLocalSearchParams } from 'expo-router';
import type { ReactNode } from 'react';
import { api } from '@/api';
import { useAction, useBooking, useCatalog } from '@/api/hooks';
import { useSession } from '@/api/session';
import type { BookingDetail, Me } from '@/api/types';
import { shortDate } from '@/domain/dates';
import { euros } from '@/domain/money';
import { cancellationText } from '@/domain/parcel';
import { PayoutBlock } from '@/features/account-blocks';
import { RequireAccount } from '@/features/gate';
import { Ask, CancelParcel, CodeCard, CodeEntry, Details, Dispute, Notes, Rating, Steps, WriteTo } from '@/features/parcel-parts';
import { Button } from '@/ui/controls';
import { Empty, ErrorText, Line, Load, Notice, Screen } from '@/ui/layout';
import { Text } from '@/ui/text';

const MOVING = ['paid', 'handed_over', 'in_transit', 'arrived'];

export default function ParcelPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSession();
  const query = useBooking(id);
  if (!query.data || !me) {
    return (
      <Screen title="Colis">
        <RequireAccount why="Connectez-vous pour suivre ce colis.">
          {() => <Load query={query}>{() => <Empty text="Ce colis est introuvable." />}</Load>}
        </RequireAccount>
      </Screen>
    );
  }
  const booking = query.data;
  if (booking.trip.traveler.id === me.id) return <Carried booking={booking} me={me} />;
  return <Sent booking={booking} mine={booking.sender.id === me.id} />;
}

function Page({ booking, title, person, children }: { booking: BookingDetail; title: string; person: string; children: ReactNode }) {
  return (
    <Screen title={title} subtitle={`${booking.kg} kg, ${person}, ${shortDate(booking.trip.departure_date)}`}>
      {booking.status === 'disputed' && (
        <Notice title="Problème en cours d’examen">Le paiement est bloqué. Notre équipe vous répondra dès que possible.</Notice>
      )}
      {children}
    </Screen>
  );
}

/** Vu par l'expéditeur, ou par l'équipe pendant un litige (sans les actions). */
function Sent({ booking, mine }: { booking: BookingDetail; mine: boolean }) {
  const settings = useCatalog().data?.settings;
  const action = useAction();
  const { status, trip } = booking;
  const moving = MOVING.includes(status);
  const { display_name } = trip.traveler;

  return (
    <Page booking={booking} title={`Colis pour ${booking.recipient_name ?? 'le destinataire'}`} person={`avec ${display_name}`}>
      {status === 'cancelled' && <Notice title="Envoi annulé">{cancellationText(booking)}</Notice>}
      {status === 'expired' && <Notice title="Réservation expirée">Le délai de paiement est dépassé. Rien n’a été débité.</Notice>}
      {status === 'pending_payment' && mine && <Button label={`Payer ${euros(booking.total_cents)}`} onPress={() => router.push(`/pay/${booking.id}`)} />}
      {status === 'delivered' && mine && <Rating booking={booking} />}
      {moving && mine && booking.code && <CodeCard booking={booking} />}
      {!['cancelled', 'expired', 'pending_payment'].includes(status) && <Steps booking={booking} />}
      <Notes booking={booking} />
      <Details booking={booking} showPhone={!mine} />
      <Line label={booking.paid_at ? 'Total payé, frais compris' : 'Total, frais compris'} value={euros(booking.total_cents)} />
      {mine && booking.paid_at && <WriteTo booking={booking} name={display_name} />}
      {mine && moving && <Dispute booking={booking} />}
      {mine && status === 'paid' && <CancelParcel booking={booking} keepsFee={settings?.keep_fee_on_sender_cancel ?? true} />}
      {mine && ['cancelled', 'expired'].includes(status) && (
        <Button label="Trouver un autre voyageur" onPress={() => router.push({ pathname: '/results', params: { route: trip.route.id, kg: booking.kg } })} />
      )}
      {api.demo && moving && (
        <Button label="Démo : étape suivante" look="soft" busy={action.busy} onPress={() => void action.run(() => api.demo!.next(booking.id))} />
      )}
    </Page>
  );
}

/** Vu par le voyageur. */
function Carried({ booking, me }: { booking: BookingDetail; me: Me }) {
  const action = useAction();
  const { status, sender, trip } = booking;
  const { display_name } = sender;
  return (
    <Page booking={booking} title={`Colis de ${display_name}`} person={`pour ${booking.recipient_name ?? 'le destinataire'}`}>
      {status === 'paid' && (
        <>
          <Notice title="À la remise, ouvrez le colis">
            Contrôlez chaque objet avec l’expéditeur et comparez avec les photos. En cas de doute, refusez.
          </Notice>
          <Button label="J’ai tout contrôlé, je prends le colis" busy={action.busy} onPress={() => void action.run(() => api.acceptParcel(booking.id))} />
          <ErrorText>{action.error}</ErrorText>
          <Ask label="Refuser ce colis" question="Pourquoi ? (facultatif)" button="Refuser et rembourser l’expéditeur" optional
            help="L’expéditeur lira votre réponse." work={(text) => api.cancelBooking(booking.id, text)} />
        </>
      )}
      {status === 'handed_over' && (
        <Notice title="Colis pris en charge">
          <Text>Confirmez votre départ le jour du vol, depuis la page de votre voyage.</Text>
          <Button label="Voir mon voyage" look="outline" onPress={() => router.dismissTo(`/trip/${trip.id}`)} />
        </Notice>
      )}
      {(status === 'in_transit' || status === 'arrived') && <CodeEntry booking={booking} />}
      {status === 'delivered' && (
        <>
          <Notice title="Livraison confirmée">
            {me.payouts_enabled
              ? `${euros(booking.base_cents)} vous sont versés sur votre compte bancaire.`
              : `${euros(booking.base_cents)} vous attendent. Ajoutez votre compte bancaire pour les recevoir.`}
          </Notice>
          <PayoutBlock me={me} />
        </>
      )}
      {status === 'cancelled' && <Notice title="Colis annulé">Vous n’avez plus rien à faire. Les kilos sont de nouveau libres.</Notice>}
      {status !== 'cancelled' && <Steps booking={booking} />}
      <Notes booking={booking} />
      <Details booking={booking} showPhone />
      <Line label="Vous gagnez" value={euros(booking.base_cents)} />
      <WriteTo booking={booking} name={display_name} senderId={sender.id} />
      {MOVING.includes(status) && <Dispute booking={booking} />}
      <Button label={`Signaler ${display_name}`} look="link"
        onPress={() => router.push(`/report?target=${sender.id}&name=${encodeURIComponent(display_name)}&booking=${booking.id}`)} />
    </Page>
  );
}
