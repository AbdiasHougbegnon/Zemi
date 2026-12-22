// Stripe ne renvoie que vers une adresse https : cette page ramène ensuite dans l'application.
const targets: Record<string, string> = {
  identity: 'zemi://account?from=identity',
  payouts: 'zemi://account?from=payouts',
  'payouts-expired': 'zemi://account?from=payouts-expired',
};

export default {
  fetch(req: Request): Response {
    const target = targets[new URL(req.url).searchParams.get('to') ?? ''] ?? 'zemi://account';
    return new Response(null, { status: 302, headers: { Location: target, 'Cache-Control': 'no-store' } });
  },
};
