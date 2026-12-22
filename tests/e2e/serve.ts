// Lance le banc d'essai seul, pour ouvrir l'application dessus : npm run test:backend
import { Backend, EMAIL_CODE, PUBLISHABLE_KEY } from './backend.ts';

const backend = await new Backend().start();
const beat = setInterval(() => void backend.worker().catch(() => undefined), 3000);
const quit = () => { clearInterval(beat); backend.stop(); process.exit(0); };
process.on('SIGINT', quit);
process.on('SIGTERM', quit);
console.log(`Banc d'essai prêt. Dans .env :
EXPO_PUBLIC_SUPABASE_URL=${backend.url}
EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${PUBLISHABLE_KEY}
Code de connexion : ${EMAIL_CODE}. Ctrl+C pour arrêter.`);
