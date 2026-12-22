import { type Href, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/api';
import { DEMO_CODE } from '@/api/demo';
import { useAction } from '@/api/hooks';
import { useSession } from '@/api/session';
import { ProfileForm } from '@/features/account-blocks';
import { Button, Field } from '@/ui/controls';
import { ErrorText, Failed, goBack, Loading, Notice, Screen } from '@/ui/layout';
import { Text } from '@/ui/text';

export default function SignIn() {
  const { next } = useLocalSearchParams<{ next?: string }>();
  const { userId, me, ready, error, retry } = useSession();
  const left = useRef(false);

  useEffect(() => {
    if (!me || left.current) return;
    left.current = true;
    // Seulement une page de l'application, jamais une adresse extérieure.
    if (next && /^\/[a-z]/.test(next)) router.replace(next as Href);
    else goBack();
  }, [me, next]);

  if (!ready || me) return <Screen title="Connexion"><Loading /></Screen>;
  if (error) return <Screen title="Connexion"><Failed error={error} onRetry={retry} /></Screen>;
  if (userId) {
    return (
      <Screen title="Votre profil">
        <Text>Une dernière étape : dites-nous qui vous êtes.</Text>
        <ProfileForm me={null} onDone={() => undefined} />
        <Button label="Se déconnecter" look="link" onPress={() => void api.signOut()} />
      </Screen>
    );
  }
  return <Screen title="Connexion"><EmailCode /></Screen>;
}

/** Pas de mot de passe : un code reçu par e-mail suffit, à l'inscription comme ensuite. */
function EmailCode() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const action = useAction();
  const address = email.trim().toLowerCase();

  const request = async () => {
    if (await action.run(() => api.requestCode(address))) setSent(true);
  };
  const type = (text: string) => {
    const digits = text.replace(/\D/g, '').slice(0, 6);
    setCode(digits);
    if (digits.length === 6) void action.run(() => api.signIn(address, digits)).then((ok) => { if (!ok) setCode(''); });
  };

  if (!sent) {
    return (
      <>
        <Text>Indiquez votre adresse e-mail. Vous recevrez un code pour vous connecter ou créer votre compte.</Text>
        <Field key="email" label="Adresse e-mail" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false}
          autoComplete="email" textContentType="emailAddress" returnKeyType="send" onSubmitEditing={() => void request()} />
        <ErrorText>{action.error}</ErrorText>
        <Button label="Recevoir mon code" busy={action.busy} disabled={!address} onPress={() => void request()} />
        <Button label="Lire les règles d’envoi" look="link" onPress={() => router.push('/rules')} />
      </>
    );
  }
  return (
    <>
      {api.demo
        ? <Notice title="Mode démo">{`Aucun e-mail n’est envoyé. Le code est ${DEMO_CODE}.`}</Notice>
        : <Text>Un code à 6 chiffres vient de partir vers {address}. Regardez aussi dans les courriers indésirables.</Text>}
      <Field key="code" label="Code reçu" value={code} onChangeText={type} inputMode="numeric" autoComplete="one-time-code" textContentType="oneTimeCode"
        editable={!action.busy} autoFocus />
      <ErrorText>{action.error}</ErrorText>
      <Button label="Renvoyer le code" look="outline" busy={action.busy} onPress={() => void request()} />
      <Button label="Changer d’adresse" look="link" onPress={() => { setSent(false); setCode(''); action.fail(null); }} />
    </>
  );
}
