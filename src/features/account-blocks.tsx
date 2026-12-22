import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '@/api';
import { useAction } from '@/api/hooks';
import type { Me } from '@/api/types';
import { AppError } from '@/domain/errors';
import { displayPhone, normalizePhone } from '@/domain/phone';
import { openPage } from '@/lib/open-page';
import { Button, Field } from '@/ui/controls';
import { Icon } from '@/ui/icon';
import { ErrorText } from '@/ui/layout';
import { Text } from '@/ui/text';
import { colors } from '@/ui/theme';

function Done({ text }: { text: string }) {
  return (
    <View style={styles.done}>
      <Icon name="check" width={3} />
      <Text kind="label" style={styles.grow}>{text}</Text>
    </View>
  );
}

type TaskProps = { title: string; text: string; button: string; work: () => Promise<void> };
function Task({ title, text, button, work }: TaskProps) {
  const action = useAction();
  return (
    <View style={styles.task}>
      <View style={styles.row}>
        <View style={styles.grow}>
          <Text kind="strong">{title}</Text>
          <Text kind="small" color="muted">{text}</Text>
        </View>
        <Button label={button} small busy={action.busy} onPress={() => void action.run(work)} />
      </View>
      <ErrorText>{action.error}</ErrorText>
    </View>
  );
}

/** Contrôle d'identité, obligatoire pour vendre ses kilos. Les documents restent chez Stripe. */
export function IdentityBlock({ me }: { me: Me }) {
  const work = () => api.verifyIdentity(openPage);
  switch (me.identity_status) {
    case 'verified':
      return <Done text="Identité vérifiée" />;
    case 'pending':
      return <Task title="Vérification en cours" text="Terminez-la, ou attendez la réponse de Stripe." button="Continuer" work={work} />;
    case 'failed':
      return <Task title="Pièce non reconnue" text="Reprenez une photo nette d’une pièce valide." button="Recommencer" work={work} />;
    case 'none':
      return <Task title="Vérifiez votre identité" text="Pièce d’identité et selfie, chez Stripe" button="Vérifier" work={work} />;
  }
}

/** Compte bancaire du voyageur, saisi chez Stripe. */
export function PayoutBlock({ me }: { me: Me }) {
  const work = () => api.setUpPayouts(openPage);
  if (me.payouts_enabled) return <Done text="Compte bancaire enregistré" />;
  return me.payouts_started
    ? <Task title="Compte bancaire à compléter" text="Il manque des informations à Stripe." button="Continuer" work={work} />
    : <Task title="Ajoutez votre compte bancaire" text="Pour recevoir vos gains, chez Stripe" button="Ajouter" work={work} />;
}

/** Nom et téléphone, à l'inscription puis dans « Mon compte ». */
export function ProfileForm({ me, onDone }: { me: Me | null; onDone: () => void }) {
  const [first, setFirst] = useState(me?.first_name ?? '');
  const [last, setLast] = useState(me?.last_name ?? '');
  const [phone, setPhone] = useState(me ? displayPhone(me.phone) : '');
  const action = useAction();
  // Après la vérification, le nom vient de la pièce d'identité et ne se modifie plus.
  const locked = me?.identity_status === 'verified';

  const save = () => action.run(async () => {
    const number = normalizePhone(phone, '+33');
    if (!first.trim() || !last.trim()) throw new AppError('name_invalid');
    if (!number) throw new AppError('phone_invalid');
    await api.saveProfile(first, last, number);
  }).then((ok) => ok && onDone());

  return (
    <View style={styles.form}>
      <Field label="Prénom" value={first} onChangeText={setFirst} editable={!locked} autoComplete="given-name" textContentType="givenName" maxLength={60} />
      <Field label="Nom" value={last} onChangeText={setLast} editable={!locked} autoComplete="family-name" textContentType="familyName" maxLength={60}
        hint={locked ? 'Ce nom vient de votre pièce d’identité.' : 'Les autres ne voient que votre prénom et l’initiale de votre nom.'} />
      <Field label="Téléphone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber"
        placeholder="06 12 34 56 78" hint="Hors de France, commencez par l’indicatif, par exemple +229." />
      <ErrorText>{action.error}</ErrorText>
      <Button label="Enregistrer" busy={action.busy} onPress={() => void save()} />
    </View>
  );
}

const styles = StyleSheet.create({
  done: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: 14, backgroundColor: colors.pale },
  task: { gap: 8, padding: 14, borderWidth: 2, borderColor: colors.indigo, borderRadius: 14 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  grow: { flexGrow: 1, flexShrink: 1, flexBasis: 150 },
  form: { gap: 18 },
});
