import { beforeAll, describe, expect, it } from 'vitest';
import { Db, World } from './database';

let db: Db;
let w: World;
let traveler: string, sender: string, stranger: string, admin: string;
let trip: string, booking: string;

beforeAll(async () => {
  db = await Db.create();
  w = new World(db);
  traveler = await w.person('Rodrigue', { verified: true });
  sender = await w.person('Awa');
  stranger = await w.person('Koffi');
  admin = await w.person('Admin');
  await db.sql('insert into private.admins values ($1)', [admin]);
  trip = await w.trip(traveler);
  booking = await w.book(sender, trip);
});

describe('droits', () => {
  it('protège toutes les tables par des règles d’accès', async () => {
    const open = await db.sql(
      `select relname from pg_class where relnamespace in ('public'::regnamespace, 'private'::regnamespace)
        and relkind = 'r' and not relrowsecurity`,
    );
    expect(open).toEqual([]);
  });

  it('interdit toute écriture directe depuis l’application', async () => {
    const writable = await db.sql(`
      select r.rolname, c.relname, p.privilege from pg_class c
      cross join (values ('anon'), ('authenticated')) r(rolname)
      cross join (values ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) p(privilege)
      where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and c.relkind = 'r'
        and (has_table_privilege(r.rolname, c.oid, p.privilege)
             or (p.privilege in ('INSERT', 'UPDATE') and has_any_column_privilege(r.rolname, c.oid, p.privilege)))`);
    expect(writable).toEqual([]);
  });

  it('n’ouvre aucune action sans compte, ni aucune fonction serveur à l’application', async () => {
    const callable = await db.sql(`
      select r.rolname, p.proname from pg_proc p cross join (values ('anon'), ('authenticated')) r(rolname)
      where p.pronamespace = 'public'::regnamespace and has_function_privilege(r.rolname, p.oid, 'EXECUTE')
        and (r.rolname = 'anon' or p.proname like 'svc\\_%')`);
    expect(callable).toEqual([]);
  });

  it('garde les fonctions internes hors de portée', async () => {
    const callable = await db.sql(`
      select distinct p.proname from pg_proc p cross join (values ('anon'), ('authenticated'), ('service_role')) r(rolname)
      where p.pronamespace = 'private'::regnamespace and has_function_privilege(r.rolname, p.oid, 'EXECUTE') order by 1`);
    expect(callable.map((r) => r.proname)).toEqual([
      'blocked_between', 'can_see_booking', 'can_see_photo', 'can_see_profile', 'follows_trip',
      'in_conversation', 'is_admin', 'is_reported', 'today',
    ]);
  });

  it('fixe le chemin de recherche de chaque fonction privilégiée', async () => {
    const loose = await db.sql(`
      select proname from pg_proc where pronamespace in ('public'::regnamespace, 'private'::regnamespace)
        and prosecdef and not coalesce(proconfig, '{}') @> array['search_path=""']`);
    expect(loose).toEqual([]);
  });
});

describe('lecture', () => {
  it('montre les annonces ouvertes à tout le monde, avec un profil limité', async () => {
    expect(await db.as(null, 'select id from public.trips')).toEqual([{ id: trip }]);
    expect(await db.as(null, 'select display_name from public.profiles')).toEqual([{ display_name: 'Rodrigue D.' }]);
  });

  it('ne donne jamais les données privées d’un compte', async () => {
    await expect(db.as(sender, 'select * from public.accounts')).rejects.toThrow('permission denied');
    await expect(db.as(sender, 'select payment_intent_id from public.bookings')).rejects.toThrow('permission denied');
    await expect(db.as(sender, 'select * from public.push_tokens')).rejects.toThrow('permission denied');
    const [me] = await db.as(sender, 'select public.me() as me');
    expect(me!.me).toMatchObject({ id: sender, phone: '+33612345678', is_admin: false });
    expect(JSON.stringify(me)).not.toContain('stripe');
  });

  it('cache une réservation non payée au voyageur, et toujours aux autres', async () => {
    const read = (who: string) => db.as(who, 'select id from public.bookings');
    expect(await read(sender)).toHaveLength(1);
    expect(await read(traveler)).toHaveLength(0);
    expect(await read(stranger)).toHaveLength(0);
    expect(await read(admin)).toHaveLength(1);
  });

  it('ne montre le code qu’à l’expéditeur, et seulement après paiement', async () => {
    const read = (who: string) => db.as(who, 'select code from public.booking_codes');
    expect(await read(sender)).toHaveLength(0);
    expect(await w.pay(booking)).toBe('paid');
    expect(await read(sender)).toHaveLength(1);
    expect(await read(traveler)).toHaveLength(0);
    expect(await read(stranger)).toHaveLength(0);
    expect(await read(admin)).toHaveLength(0);
  });

  it('réserve les photos à l’expéditeur et à son voyageur', async () => {
    const read = (who: string) => db.as(who, 'select name from storage.objects');
    expect(await read(sender)).toHaveLength(1);
    expect(await read(traveler)).toHaveLength(1);
    expect(await read(stranger)).toHaveLength(0);
  });

  it('empêche de déposer une photo chez quelqu’un d’autre', async () => {
    await expect(
      db.as(stranger, `insert into storage.objects (bucket_id, name) values ('parcel-photos', $1)`, [`${sender}/x.jpg`]),
    ).rejects.toThrow('row-level security');
  });

  it('montre l’expéditeur à son voyageur, pas aux inconnus', async () => {
    const read = (who: string) => db.as(who, 'select id from public.profiles where id = $1', [sender]);
    expect(await read(traveler)).toHaveLength(1);
    expect(await read(stranger)).toHaveLength(0);
  });

  it('réserve l’administration aux administrateurs', async () => {
    for (const call of [
      `select public.suspend_user('${sender}', true)`, `select public.close_report(1)`, `select public.retry_money(1)`,
      `select public.resolve_dispute('${booking}', 'pay', 'pour moi')`,
    ]) {
      await expect(db.as(traveler, call)).rejects.toThrow('forbidden');
      await expect(db.as(null, call)).rejects.toThrow('permission denied');
    }
    expect(await db.as(traveler, 'select * from public.money_jobs')).toEqual([]);
    expect(await db.as(traveler, 'select * from public.reports')).toEqual([]);
  });

  it('garde lisibles les trajets fermés, pour les anciens colis', async () => {
    expect(await db.as(null, 'select id, active from public.routes order by position')).toEqual([
      { id: 'PAR-COO', active: true }, { id: 'PAR-DKR', active: false },
    ]);
  });
});
