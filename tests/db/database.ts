import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const root = join(import.meta.dirname, '../..');

/** Les vraies migrations du projet. Les extensions propres à Supabase sont remplacées par la doublure. */
export function migrationSql(): string {
  const dir = join(root, 'supabase/migrations');
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const stub = readFileSync(join(import.meta.dirname, 'supabase-stub.sql'), 'utf8');
  return [stub, ...files.map((f) => readFileSync(join(dir, f), 'utf8'))]
    .join('\n')
    .replace(/^create extension if not exists pg_(net|cron);$/gm, '');
}

type Row = Record<string, any>;

export class Db {
  readonly pg: PGlite;
  private constructor(pg: PGlite) { this.pg = pg; }

  static async create(): Promise<Db> {
    const pg = new PGlite();
    await pg.exec(migrationSql());
    return new Db(pg);
  }

  /** Requête du propriétaire de la base (préparation et vérifications). */
  async sql<T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> {
    return (await this.pg.query<T>(text, params)).rows;
  }

  /** Requête faite exactement comme depuis l'application : même rôle, mêmes règles d'accès. */
  async as<T extends Row = Row>(user: string | null, text: string, params: unknown[] = []): Promise<T[]> {
    return this.pg.transaction(async (tx) => {
      const claims = user ? JSON.stringify({ sub: user, role: 'authenticated' }) : '';
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [claims]);
      await tx.exec(`set local role ${user ? 'authenticated' : 'anon'}`);
      return (await tx.query<T>(text, params)).rows;
    });
  }

  /** Requête faite comme depuis les fonctions du serveur (clé secrète). */
  async service<T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> {
    return this.pg.transaction(async (tx) => {
      await tx.exec('set local role service_role');
      return (await tx.query<T>(text, params)).rows;
    });
  }
}

let counter = 0;
export const uuid = () => crypto.randomUUID();

/** Raccourcis pour fabriquer des personnes, des voyages et des colis dans n'importe quel état. */
export class World {
  readonly db: Db;
  constructor(db: Db) { this.db = db; }

  async person(first = 'Awa', { verified = false, push = true } = {}): Promise<string> {
    const id = uuid();
    await this.db.as(id, 'select public.save_profile($1, $2, $3)', [first, 'Dossou', '+33612345678']);
    if (verified) await this.db.sql(`update public.profiles set identity_status = 'verified' where id = $1`, [id]);
    if (push) await this.db.as(id, 'select public.save_push_token($1)', [`ExponentPushToken[${id}]`]);
    return id;
  }

  async trip(traveler: string, { kg = 10, price = 800, inDays = 3 } = {}): Promise<string> {
    const [row] = await this.db.as(
      traveler,
      `select public.publish_trip('PAR-COO', private.today() + $1::int, $2, $3, 'Gare du Nord', 'Haie Vive') as id`,
      [inDays, kg, price],
    );
    return row!.id;
  }

  async photo(owner: string): Promise<string> {
    const path = `${owner}/${++counter}.jpg`;
    await this.db.as(owner, `insert into storage.objects (bucket_id, name) values ('parcel-photos', $1)`, [path]);
    return path;
  }

  async book(sender: string, trip: string, { kg = 5, total }: { kg?: number; total?: number } = {}): Promise<string> {
    const photo = await this.photo(sender);
    const [t] = await this.db.sql('select price_cents from public.trips where id = $1', [trip]);
    const base = kg * t!.price_cents;
    const expected = total ?? base + Math.max(200, Math.round((base * 500) / 10000));
    const [row] = await this.db.as(
      sender,
      `select public.create_booking($1, $2, array['vetements'], '3 robes', array[$3], 'Clarisse A.', '+2290155555555', true, $4) as id`,
      [trip, kg, photo, expected],
    );
    return row!.id;
  }

  async pay(booking: string): Promise<string> {
    const intent = `pi_${booking}`;
    const [b] = await this.db.sql('select total_cents, payment_intent_id from public.bookings where id = $1', [booking]);
    if (!b!.payment_intent_id) await this.db.service('select public.svc_attach_intent($1, $2)', [booking, intent]);
    const [r] = await this.db.service('select public.svc_payment_succeeded($1, $2, $3) as r', [intent, `ch_${booking}`, b!.total_cents]);
    return r!.r;
  }

  async code(booking: string): Promise<string> {
    return (await this.db.sql('select code from public.booking_codes where booking_id = $1', [booking]))[0]!.code;
  }

  async booking(id: string): Promise<Row> {
    return (await this.db.sql('select * from public.bookings where id = $1', [id]))[0]!;
  }

  async kgLeft(trip: string): Promise<number> {
    return (await this.db.sql('select kg_left from public.trips where id = $1', [trip]))[0]!.kg_left;
  }

  async job(booking: string): Promise<Row | undefined> {
    return (await this.db.sql('select * from public.money_jobs where booking_id = $1', [booking]))[0];
  }

  /** Avance le calendrier : le voyage a lieu il y a `days` jours. */
  async departed(trip: string, days = 0): Promise<void> {
    await this.db.sql('update public.trips set departure_date = private.today() - $2::int where id = $1', [trip, days]);
  }

  /** Colis payé et confié, avion parti. */
  async inFlight(sender: string, traveler: string, options: { kg?: number } = {}) {
    const trip = await this.trip(traveler);
    const booking = await this.book(sender, trip, options);
    await this.pay(booking);
    await this.db.as(traveler, 'select public.accept_parcel($1)', [booking]);
    await this.departed(trip);
    await this.db.as(traveler, `select public.advance_trip($1, 'in_transit')`, [trip]);
    return { trip, booking };
  }
}
