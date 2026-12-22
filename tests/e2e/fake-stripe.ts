import { createServer, type Server } from 'node:http';
import Stripe from 'stripe';

type Obj = Record<string, any>;
const WEBHOOK_SECRET = 'whsec_essai';

/** Un faux Stripe : juste les adresses utilisées par Zémi, avec les mêmes garde-fous sur les montants. */
export class FakeStripe {
  readonly intents = new Map<string, Obj>();
  readonly sessions = new Map<string, Obj>();
  readonly accounts = new Map<string, Obj>();
  readonly transfers: Obj[] = [];
  readonly refunds: Obj[] = [];
  readonly pushes: Obj[] = [];
  readonly deadTokens = new Set<string>();
  /** Prochaines pannes : « avant » ne fait rien, « après » exécute puis perd la réponse. */
  readonly failures: { path: string; when: 'before' | 'after' }[] = [];
  webhookUrl = '';

  private readonly replies = new Map<string, Obj>();
  private serial = 0;
  private server: Server | undefined;

  readonly port: number;

  constructor(port: number) { this.port = port; }
  get url() { return `http://127.0.0.1:${this.port}`; }
  static readonly webhookSecret = WEBHOOK_SECRET;

  private id = (prefix: string) => `${prefix}_essai${++this.serial}`;

  async start(): Promise<void> {
    this.server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const raw = Buffer.concat(chunks).toString();
      const url = new URL(req.url!, this.url);
      const body: Obj = req.headers['content-type']?.includes('json')
        ? JSON.parse(raw || '{}')
        : Object.fromEntries(new URLSearchParams(raw || url.search));
      const send = (status: number, data: unknown, headers: Obj = {}) => {
        res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
        res.end(JSON.stringify(data));
      };
      const page = /^\/page\/(\w+)$/.exec(url.pathname);
      if (page) { // la personne remplit le formulaire de Stripe, puis revient
        if (this.intents.has(page[1]!)) { // carte acceptée : http://127.0.0.1:55302/page/pi_essai…
          this.charge(page[1]!);
          await this.notify('payment_intent.succeeded', this.intents.get(page[1]!)!);
          return send(200, { paid: page[1] });
        }
        const session = this.sessions.get(page[1]!);
        if (session) await this.verify(session.id, true);
        const account = this.accounts.get(page[1]!);
        if (account) this.activate(account.id);
        const back = session?.return_url ?? account?.return_url;
        return back ? send(302, {}, { Location: back }) : send(404, {});
      }
      const failure = this.failures.findIndex((f) => url.pathname === f.path && req.method === 'POST');
      const kind = failure >= 0 ? this.failures.splice(failure, 1)[0]!.when : undefined;
      // 402 n'est pas réessayé par la bibliothèque Stripe : la panne remonte jusqu'à notre code.
      const broken = () => send(402, { error: { type: 'card_error', message: 'Panne simulée' } });
      if (kind === 'before') return broken();

      const key = req.headers['idempotency-key'] as string | undefined;
      let reply = key && this.replies.get(key);
      if (!reply) {
        reply = this.handle(req.method!, url.pathname, body);
        if (key && req.method === 'POST') this.replies.set(key, reply);
      }
      if (kind === 'after') return broken();
      return send(reply.error ? 400 : 200, reply);
    });
    await new Promise<void>((resolve) => this.server!.listen(this.port, '127.0.0.1', resolve));
  }
  stop() { this.server?.close(); this.server?.closeAllConnections(); }

  private handle(method: string, path: string, body: Obj): Obj {
    const [, version, ...parts] = path.split('/');
    const last = parts.at(-1)!;
    const list = (data: Obj[]) => ({ object: 'list', data, has_more: false });

    if (path === '/--/api/v2/push/send') {
      const messages = Object.values(body);
      this.pushes.push(...messages);
      return {
        data: messages.map((m) => (this.deadTokens.has(m.to)
          ? { status: 'error', details: { error: 'DeviceNotRegistered' } } : { status: 'ok', id: this.id('push') })),
      };
    }
    if (version === 'v1' && parts[0] === 'payment_intents') {
      if (method === 'POST') {
        const intent = {
          id: this.id('pi'), object: 'payment_intent', amount: Number(body.amount), amount_received: 0, currency: body.currency,
          status: 'requires_payment_method', latest_charge: null, transfer_group: body.transfer_group,
        } as Obj;
        intent.client_secret = `${intent.id}_secret_x`;
        this.intents.set(intent.id, intent);
        return intent;
      }
      return this.intents.get(last)!;
    }
    if (version === 'v1' && parts[0] === 'refunds') {
      const mine = this.refunds.filter((r) => r.payment_intent === body.payment_intent);
      if (method === 'GET') return list(mine);
      const intent = this.intents.get(body.payment_intent)!;
      const left = intent.amount_received - mine.reduce((sum, r) => sum + r.amount, 0);
      if (Number(body.amount) > left) return { error: { type: 'invalid_request_error', message: 'Refund greater than charge' } };
      const refund = { id: this.id('re'), object: 'refund', amount: Number(body.amount), payment_intent: intent.id, status: 'succeeded' };
      this.refunds.push(refund);
      return refund;
    }
    if (version === 'v1' && parts[0] === 'transfers') {
      if (method === 'GET') return list(this.transfers.filter((t) => t.transfer_group === body.transfer_group));
      if (!this.accounts.get(body.destination)?.active) {
        return { error: { type: 'invalid_request_error', message: 'Account cannot receive transfers' } };
      }
      const transfer = {
        id: this.id('tr'), object: 'transfer', amount: Number(body.amount), destination: body.destination, reversed: false,
        transfer_group: body.transfer_group, source_transaction: body.source_transaction,
      };
      this.transfers.push(transfer);
      return transfer;
    }
    if (path.startsWith('/v1/identity/verification_sessions')) {
      if (method === 'POST' && last === 'redact') {
        const session = this.sessions.get(parts.at(-2)!)!;
        session.redaction = { status: 'processing' };
        return session;
      }
      if (method === 'POST') {
        const id = this.id('vs');
        const session = {
          id, object: 'identity.verification_session', status: 'requires_input', url: `${this.url}/page/${id}`,
          return_url: body.return_url, metadata: { user_id: body['metadata[user_id]'] }, last_error: null, verified_outputs: null,
        };
        this.sessions.set(id, session);
        return session;
      }
      return this.sessions.get(last)!;
    }
    if (path === '/v2/core/accounts' && method === 'POST') {
      const account = { id: this.id('acct'), object: 'v2.core.account', active: false, request: body } as Obj;
      this.accounts.set(account.id, account);
      return account;
    }
    if (path.startsWith('/v2/core/accounts/')) {
      const account = this.accounts.get(last)!;
      const status = account.active ? 'active' : 'restricted';
      return {
        id: account.id, object: 'v2.core.account',
        configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { status, status_details: [] } } } } },
      };
    }
    if (path === '/v2/core/account_links') {
      this.accounts.get(body.account)!.return_url = body.use_case.account_onboarding.return_url;
      return { object: 'v2.core.account_link', account: body.account, url: `${this.url}/page/${body.account}` };
    }
    return { error: { type: 'invalid_request_error', message: `Adresse non prévue : ${method} ${path}` } };
  }

  // ---------------------------------------------------------------- Ce que font les clients chez Stripe

  /** La carte est acceptée. Le message à Zémi part à part, comme en vrai. */
  charge(intentId: string) {
    const intent = this.intents.get(intentId)!;
    Object.assign(intent, { status: 'succeeded', amount_received: intent.amount, latest_charge: this.id('ch') });
  }
  async verify(sessionId: string, ok: boolean) {
    const session = this.sessions.get(sessionId)!;
    Object.assign(session, ok
      ? { status: 'verified', verified_outputs: { first_name: 'RODRIGUE', last_name: 'HOUNSOU' } }
      : { status: 'requires_input', last_error: { code: 'document_unverified_other' } });
    await this.notify(`identity.verification_session.${ok ? 'verified' : 'requires_input'}`, session);
  }
  activate(accountId: string) { this.accounts.get(accountId)!.active = true; }

  /** Envoie un message signé, comme Stripe. */
  async notify(type: string, object: Obj, secret = WEBHOOK_SECRET): Promise<Response> {
    const payload = JSON.stringify({ id: this.id('evt'), object: 'event', type, data: { object } });
    const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret });
    return fetch(this.webhookUrl, { method: 'POST', body: payload, headers: { 'stripe-signature': signature } });
  }
}
