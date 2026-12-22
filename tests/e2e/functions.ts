// Exécuté par Deno : sert les vraies fonctions du serveur, avec Stripe et Expo détournés vers le banc d'essai.
import deleteAccount from '../../supabase/functions/delete-account/index.ts';
import back from '../../supabase/functions/return/index.ts';
import stripeWebhook from '../../supabase/functions/stripe-webhook/index.ts';
import stripe from '../../supabase/functions/stripe/index.ts';
import worker from '../../supabase/functions/worker/index.ts';

const fake = Deno.env.get('FAKE_STRIPE_URL')!;
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  const target = url.replace('https://api.stripe.com', fake).replace('https://exp.host', fake);
  return realFetch(input instanceof Request && target !== url ? new Request(target, input) : target === url ? input : target, init);
};

const functions: Record<string, { fetch: (req: Request) => Response | Promise<Response> }> = {
  stripe, 'stripe-webhook': stripeWebhook, worker, return: back, 'delete-account': deleteAccount,
};
Deno.serve({ port: Number(Deno.env.get('PORT')), hostname: '127.0.0.1', onListen: () => console.log('READY') }, (req) => {
  const name = new URL(req.url).pathname.split('/')[3] ?? '';
  return functions[name]?.fetch(req) ?? new Response('Fonction inconnue', { status: 404 });
});
