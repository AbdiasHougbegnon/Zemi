# Zémi

Application iPhone et Android pour envoyer un colis avec un voyageur, de Paris à Cotonou.
L'expéditeur réserve des kilos et paie. Le voyageur n'est payé qu'une fois le colis remis, grâce à un code à 4 chiffres.

**Tarif :** 8 € le kilo conseillés (10 € au plus), 5 % de frais avec 2 € minimum, annonces les moins chères en premier.

## Essayer tout de suite (mode démo)

```powershell
npm install
npm run web
```

Sans fichier `.env`, tout est fictif et rien n'est enregistré. Le code de connexion est `123456`.
Sur un vrai téléphone, lance `npx expo start --go` et scanne le QR code avec Expo Go (non testé à ce jour).

## Ce que contient le projet

| Dossier | Rôle |
|---|---|
| `src/app` | Les écrans (Expo Router) |
| `src/features`, `src/ui` | Les blocs des écrans et le style |
| `src/domain` | Les règles : prix, dates, téléphones, messages d'erreur |
| `src/api` | L'accès aux données, réel (`live.ts`) ou démo (`demo.ts`) |
| `supabase/migrations` | La base de données et ses droits d'accès |
| `supabase/functions` | Paiements, identité, virements, suppression de compte |
| `tests` | Les tests |

## Mise en service

Fais d'abord **tout en mode test** (Stripe « sandbox »), puis recommence les étapes 3 à 6 avec les clés réelles.

### 1. Créer les comptes

| Service | Pour quoi | Prix |
|---|---|---|
| [Supabase](https://supabase.com) | Base, connexion, photos | Offre gratuite pour les essais |
| [Stripe](https://stripe.com/fr) | Paiement, virements, identité | À l'usage |
| Un service d'e-mails avec SMTP | Envoyer les codes de connexion | Souvent gratuit au début |
| [Expo](https://expo.dev) | Compiler l'application | Offre gratuite pour les essais |
| Apple Developer | App Store | 99 $ par an |
| Google Play Console | Play Store | 25 $ une fois |

### 2. Brancher l'envoi d'e-mails

Dans Supabase : Authentication, puis les réglages SMTP. Mets-y les accès de ton service d'e-mails.
**Fais-le avant l'étape 3 :** sans cela, l'offre gratuite refuse le modèle d'e-mail de Zémi, et seuls les membres de ton équipe Supabase reçoivent les codes.
Pense aussi à relever ensuite la limite d'e-mails par heure.

### 3. Installer le serveur

L'identifiant du projet (`REF`) est dans l'adresse de son tableau de bord.

```powershell
npx supabase login
npx supabase link --project-ref REF
npx supabase db push
npx supabase config push
```

Dans Stripe, active **Connect** et **Identity**, puis crée un webhook :

- adresse : `https://REF.supabase.co/functions/v1/stripe-webhook`
- événements : `payment_intent.succeeded`, `charge.dispute.created`, `identity.verification_session.verified`, `identity.verification_session.requires_input`

Copie `supabase/functions/.env.example` sous le nom `supabase/functions/.env`, remplis-le, puis :

```powershell
npx supabase secrets set --env-file supabase/functions/.env
npx supabase functions deploy
```

**Important :** dans Stripe, règle les virements vers *ta* banque sur « manuel ». Sinon l'argent des colis en route partirait sur ton compte avant que les voyageurs soient payés. Ne retire que tes frais.

### 4. Démarrer les tâches automatiques

Virements, remboursements et notifications partent chaque minute. Dans l'éditeur SQL de Supabase :

```sql
select vault.create_secret('https://REF.supabase.co/functions/v1/worker', 'zemi_worker_url');
select vault.create_secret('LE_MEME_WORKER_SECRET', 'zemi_worker_secret');
```

Sans cette étape, **aucun voyageur n'est payé**.

### 5. Devenir administrateur

Connecte-toi une fois dans l'application, puis dans l'éditeur SQL :

```sql
insert into private.admins select id from auth.users where email = 'TON_ADRESSE';
```

« Administration » apparaît alors dans « Mon compte » : litiges, signalements, virements en échec.

### 6. Compiler l'application

Copie `.env.example` sous le nom `.env` et mets-y les trois clés **publiques**. Enregistre les mêmes dans Expo pour chaque environnement (`eas env:set`), car `.env` ne part pas avec le code.

```powershell
npx eas-cli@latest init
npx eas-cli@latest build --profile preview --platform android
```

- `preview` donne une application à installer pour tester, `production` celle des stores.
- Le paiement, Apple Pay, Google Pay et les notifications Android ne marchent pas dans Expo Go : il faut une application compilée.
- **Apple Pay :** crée l'identifiant `merchant.app.zemi.mobile` chez Apple et déclare-le dans Stripe.
- **Notifications Android :** ajoute ton `google-services.json` ([guide Expo](https://docs.expo.dev/push-notifications/fcm-credentials/)).
- L'identifiant `app.zemi.mobile` (dans `app.json`) devient définitif au premier envoi sur un store.

## À régler avant d'ouvrir au public

- **Nom :** vérifie que « Zémi » est libre (marque, stores, domaine).
- **Avocat :** conditions d'utilisation, responsabilité en cas de colis interdit, garde de l'argent par Stripe, liste des objets interdits.
- **Vie privée :** les stores exigent une page de politique de confidentialité en ligne. Elle n'est pas fournie.
- **Voyageurs :** ils doivent résider en France et avoir un compte bancaire, car leurs comptes Stripe sont créés pour la France.
- **Mobile Money :** pas encore proposé. Il faudra un autre prestataire que Stripe pour le Bénin.
- **« Le moins cher » :** ne l'affiche que si tu peux le prouver avec des relevés de prix.

## Changer les règles

Tout se règle dans la base, sans republier l'application :

```sql
update public.settings set fee_bps = 800;                             -- frais à 8 %
update public.settings set keep_fee_on_sender_cancel = false;         -- rendre aussi les frais à l'annulation
update public.routes set suggested_price_cents = 750 where id = 'PAR-COO';
update public.routes set active = true where id = 'PAR-DKR';          -- ouvrir Paris–Dakar
```

## Vérifier le code

```powershell
npm run typecheck
npm run lint
npm test
npm run functions:check
npm run test:e2e
```

`test:e2e` joue le parcours complet (inscription, paiement, virement, remboursement) avec une vraie base dans Docker et un faux Stripe.
`npm run test:backend` laisse ce banc d'essai ouvert, pour y brancher l'application.
