import { type ChildProcess, execFile, execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { globSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { exportJWK, generateKeyPair, jwtVerify, SignJWT } from 'jose';
import { migrationSql } from '../db/database.ts';
import { FakeStripe } from './fake-stripe.ts';

const root = join(import.meta.dirname, '../..');
const run = promisify(execFile);
const DB = 'zemi-test-db', REST = 'zemi-test-rest', NETWORK = 'zemi-test';
const PORTS = { gateway: 55300, rest: 55301, stripe: 55302, functions: 55303 };

export const PUBLISHABLE_KEY = 'sb_publishable_essai';
const SECRET_KEY = 'sb_secret_essai';
export const WORKER_SECRET = 'secret-du-worker';
/** Le code reçu « par e-mail » pendant les essais. */
export const EMAIL_CODE = '123456';

/**
 * Un Supabase miniature sur cet ordinateur : vraie base Postgres, vrai PostgREST et vraies fonctions
 * du serveur. Seuls les e-mails, le stockage des photos et Stripe sont imités. Il faut Docker.
 */
export class Backend {
  readonly url = `http://127.0.0.1:${PORTS.gateway}`;
  readonly stripe = new FakeStripe(PORTS.stripe);
  readonly users = new Map<string, { id: string; email: string }>();
  readonly files = new Map<string, Buffer>();
  readonly logs: string[] = [];
  private keys!: Awaited<ReturnType<typeof generateKeyPair>>;
  private jwks = '';
  private gateway: Server | undefined;
  private functions: ChildProcess | undefined;
  private roleTokens = { anon: '', service_role: '' };

  async start(): Promise<this> {
    this.keys = await generateKeyPair('ES256');
    this.jwks = JSON.stringify({ keys: [{ ...(await exportJWK(this.keys.publicKey)), alg: 'ES256', kid: 'essai', use: 'sig' }] });
    for (const role of ['anon', 'service_role'] as const) this.roleTokens[role] = await this.sign({ role }, '1d');

    this.removeContainers();
    execFileSync('docker', ['network', 'create', NETWORK], { stdio: 'ignore' });
    execFileSync('docker', ['run', '-d', '--rm', '--name', DB, '--network', NETWORK, '--memory', '300m',
      '-e', 'POSTGRES_PASSWORD=postgres', 'postgres:16', '-c', 'fsync=off'], { stdio: 'ignore' });
    const functionsReady = this.startFunctions();
    await this.until(() => execFileSync('docker', ['exec', DB, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-c', 'select 1'],
      { stdio: 'ignore', env: { ...process.env, PGPASSWORD: 'postgres' } }));
    await this.sql(`${migrationSql()}
      create role authenticator login noinherit password 'essai';
      grant anon, authenticated, service_role to authenticator;`);
    execFileSync('docker', ['run', '-d', '--rm', '--name', REST, '--network', NETWORK, '--memory', '128m',
      '-p', `127.0.0.1:${PORTS.rest}:3000`,
      '-e', `PGRST_DB_URI=postgres://authenticator:essai@${DB}:5432/postgres`, '-e', 'PGRST_DB_SCHEMAS=public,storage',
      '-e', 'PGRST_DB_ANON_ROLE=anon', '-e', `PGRST_JWT_SECRET=${this.jwks}`, 'postgrest/postgrest:latest'], { stdio: 'ignore' });
    await this.stripe.start();
    this.stripe.webhookUrl = `${this.url}/functions/v1/stripe-webhook`;
    await this.startGateway();
    await Promise.all([functionsReady, this.until(async () => {
      if (!(await fetch(`http://127.0.0.1:${PORTS.rest}/routes`)).ok) throw new Error('PostgREST pas prêt');
    })]);
    return this;
  }

  stop() {
    this.functions?.kill();
    this.gateway?.close();
    this.gateway?.closeAllConnections();
    this.stripe.stop();
    this.removeContainers();
  }

  /** Requête directe dans la base, pour préparer une situation ou vérifier un résultat. */
  async sql(text: string): Promise<string> {
    const child = run('docker', ['exec', '-i', DB, 'psql', '-v', 'ON_ERROR_STOP=1', '-qtA', '-U', 'postgres'], { maxBuffer: 1e8 });
    child.child.stdin!.end(text);
    return (await child).stdout.trim();
  }

  async worker(secret = WORKER_SECRET): Promise<Response> {
    return fetch(`${this.url}/functions/v1/worker`, { method: 'POST', headers: { 'x-worker-secret': secret } });
  }

  // ---------------------------------------------------------------- Démarrage

  private removeContainers() {
    for (const args of [['rm', '-f', DB, REST], ['network', 'rm', NETWORK]]) {
      try { execFileSync('docker', args, { stdio: 'ignore' }); } catch { /* rien à retirer */ }
    }
  }

  private async until(check: () => unknown) {
    for (let i = 0; ; i++) {
      try { return await check(); } catch (error) {
        if (i > 100) throw error;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
  }

  private startFunctions(): Promise<void> {
    // Le vrai binaire plutôt que le raccourci .cmd de npm : ainsi, l'arrêt arrête bien Deno.
    const [deno] = globSync('node_modules/{@deno/*,deno}/deno{,.exe}', { cwd: root });
    this.functions = spawn(join(root, deno!), ['run', '--quiet', '--allow-net', '--allow-env', '--allow-read', '--allow-sys', 'tests/e2e/functions.ts'], {
      cwd: root,
      env: {
        ...process.env,
        PORT: String(PORTS.functions),
        SUPABASE_URL: this.url,
        SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: PUBLISHABLE_KEY }),
        SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET_KEY }),
        SUPABASE_JWKS: this.jwks,
        STRIPE_SECRET_KEY: 'sk_test_essai',
        STRIPE_WEBHOOK_SECRET: FakeStripe.webhookSecret,
        WORKER_SECRET,
        FAKE_STRIPE_URL: this.stripe.url,
      },
    });
    return new Promise((resolve, reject) => {
      const onData = (data: Buffer) => {
        this.logs.push(String(data));
        if (String(data).includes('READY')) resolve();
      };
      this.functions!.stdout!.on('data', onData);
      this.functions!.stderr!.on('data', onData);
      this.functions!.on('exit', () => reject(new Error(`Fonctions arrêtées : ${this.logs.join('')}`)));
    });
  }

  private sign(claims: Record<string, unknown>, expires: string) {
    return new SignJWT(claims).setProtectedHeader({ alg: 'ES256', kid: 'essai' }).setIssuedAt().setExpirationTime(expires)
      .setIssuer(`${this.url}/auth/v1`).sign(this.keys.privateKey);
  }

  // ---------------------------------------------------------------- Passerelle : /auth, /rest, /storage, /functions

  private async startGateway() {
    this.gateway = createServer(async (req, res) => {
      const cors = {
        'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization',
        'access-control-allow-methods': '*', 'access-control-expose-headers': '*',
      };
      const send = (status: number, body: unknown = null, headers: Record<string, string> = {}) => {
        res.writeHead(status, { ...cors, 'content-type': 'application/json', ...headers });
        res.end(body === null ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body));
      };
      if (req.method === 'OPTIONS') return send(204);
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const body = Buffer.concat(chunks);
        const url = new URL(req.url!, this.url);
        const [, service, , ...rest] = url.pathname.split('/');
        const path = rest.map(decodeURIComponent).join('/');
        if (service === 'auth') return await this.auth(req, path, body, send);
        if (service === 'storage') return await this.storage(req, path, body, send);
        const target = service === 'functions'
          ? `http://127.0.0.1:${PORTS.functions}${req.url}`
          : `http://127.0.0.1:${PORTS.rest}/${rest.join('/')}${url.search}`;
        const headers = new Headers();
        for (const [name, value] of Object.entries(req.headers)) {
          if (!['host', 'connection', 'content-length'].includes(name)) headers.set(name, String(value));
        }
        if (service === 'rest') headers.set('authorization', `Bearer ${this.token(req)}`);
        const answer = await fetch(target, { method: req.method!, headers, redirect: 'manual', ...(body.length && { body }) });
        const forwarded = Object.fromEntries([...answer.headers].filter(([name]) =>
          !['content-encoding', 'content-length', 'transfer-encoding', 'connection'].includes(name)));
        const content = Buffer.from(await answer.arrayBuffer());
        send(answer.status, content.length ? content : null, { ...forwarded, ...cors });
      } catch (error) {
        send(500, { message: String(error) });
      }
    });
    await new Promise<void>((resolve) => this.gateway!.listen(PORTS.gateway, '127.0.0.1', resolve));
  }

  /** Comme la passerelle de Supabase : une clé « sb_… » devient un jeton du rôle correspondant. */
  private token(req: IncomingMessage): string {
    const bearer = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
    if (bearer && !bearer.startsWith('sb_')) return bearer;
    return this.roleTokens[req.headers.apikey === SECRET_KEY ? 'service_role' : 'anon'];
  }

  private async session(user: { id: string; email: string }) {
    return {
      access_token: await this.sign({ sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated', session_id: randomUUID() }, '1h'),
      token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
      refresh_token: user.id, user: { ...user, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() },
    };
  }

  private async auth(req: IncomingMessage, path: string, body: Buffer, send: (status: number, body?: unknown) => void) {
    const data = body.length ? JSON.parse(String(body)) : {};
    if (path === 'otp') {
      if (!/^\S+@\S+\.\S+$/.test(data.email)) return send(400, { code: 400, error_code: 'validation_failed', msg: 'Invalid email' });
      if (!this.users.has(data.email)) this.users.set(data.email, { id: randomUUID(), email: data.email });
      return send(200, {});
    }
    if (path === 'verify') {
      const user = this.users.get(data.email);
      if (!user || data.token !== EMAIL_CODE) return send(403, { code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid' });
      return send(200, await this.session(user));
    }
    if (path === 'token') {
      const user = [...this.users.values()].find((u) => u.id === data.refresh_token);
      return user ? send(200, await this.session(user)) : send(400, { error_code: 'refresh_token_not_found', msg: 'Invalid' });
    }
    if (path === 'logout') return send(204);
    if (path === '.well-known/jwks.json') return send(200, JSON.parse(this.jwks));
    if (path.startsWith('admin/users/') && req.headers.apikey === SECRET_KEY) {
      const user = [...this.users.values()].find((u) => path.endsWith(u.id));
      if (!user) return send(404, { code: 404, error_code: 'user_not_found', msg: 'User not found' });
      if (req.method === 'DELETE') this.users.delete(user.email);
      return send(200, req.method === 'DELETE' ? {} : user);
    }
    return send(404, { msg: `Adresse non prévue : ${path}` });
  }

  /** Les fichiers sont en mémoire, mais les droits sont ceux des vraies règles de storage.objects. */
  private async storage(req: IncomingMessage, path: string, body: Buffer, send: (status: number, body?: unknown, headers?: Record<string, string>) => void) {
    const table = (search: string, init: RequestInit = {}) => fetch(`http://127.0.0.1:${PORTS.rest}/objects${search}`, {
      ...init,
      headers: {
        authorization: `Bearer ${this.token(req)}`, 'content-type': 'application/json',
        'accept-profile': 'storage', 'content-profile': 'storage', prefer: 'return=minimal',
      },
    });
    const signed = /^object\/sign\/parcel-photos\/(.+)$/.exec(path);
    if (signed && req.method === 'GET') {
      await jwtVerify(new URL(req.url!, this.url).searchParams.get('token')!, this.keys.publicKey, { subject: signed[1]! });
      return send(200, this.files.get(signed[1]!), { 'content-type': 'image/jpeg' });
    }
    if (path === 'object/sign/parcel-photos') {
      const { paths } = JSON.parse(String(body)) as { paths: string[] };
      const visible = await (await table(`?select=name&bucket_id=eq.parcel-photos`)).json() as { name: string }[];
      return send(200, await Promise.all(paths.map(async (name) => (visible.some((o) => o.name === name)
        ? { path: name, error: null, signedURL: `/object/sign/parcel-photos/${name}?token=${await new SignJWT({}).setSubject(name).setProtectedHeader({ alg: 'ES256' }).sign(this.keys.privateKey)}` }
        : { path: name, error: 'Either the object does not exist or you do not have access to it', signedURL: null }))));
    }
    if (path === 'object/parcel-photos' && req.method === 'DELETE') {
      const { prefixes } = JSON.parse(String(body)) as { prefixes: string[] };
      for (const name of prefixes) {
        await table(`?bucket_id=eq.parcel-photos&name=eq.${encodeURIComponent(name)}`, { method: 'DELETE' });
        this.files.delete(name);
      }
      return send(200, prefixes.map((name) => ({ name })));
    }
    const upload = /^object\/parcel-photos\/(.+)$/.exec(path);
    if (upload && req.method === 'POST') {
      const added = await table('', { method: 'POST', body: JSON.stringify({ bucket_id: 'parcel-photos', name: upload[1] }) });
      if (!added.ok) return send(403, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' });
      this.files.set(upload[1]!, body);
      return send(200, { Id: randomUUID(), Key: `parcel-photos/${upload[1]}` });
    }
    return send(404, { message: `Adresse non prévue : ${path}` });
  }
}
