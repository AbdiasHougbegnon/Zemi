import { type SupabaseContext, withSupabase } from 'npm:@supabase/server@1.10.0';

export { withSupabase };
export type Admin = SupabaseContext['supabaseAdmin'];

/** Refus prévu : l'application reçoit le code et l'explique (src/lib/errors.ts). */
export class Refusal extends Error {
  constructor(readonly code: string, readonly status = 409) {
    super(code);
  }
}

/** Appelle une fonction de la base. Ses « raise exception 'code' » deviennent des refus. */
export async function call<T = void>(db: Admin, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (!error) return data as T;
  if (error.code === 'P0001') throw new Refusal(error.message);
  throw new Error(`${name} : ${error.message}`);
}

/** Exécute le travail et répond toujours en JSON. Les pannes sont journalisées, jamais détaillées au client. */
export async function reply(work: () => Promise<unknown>): Promise<Response> {
  try {
    return Response.json((await work()) ?? { ok: true });
  } catch (error) {
    if (error instanceof Refusal) return Response.json({ error: error.code }, { status: error.status });
    console.error(error);
    return Response.json({ error: 'server_error' }, { status: 500 });
  }
}

export function secret(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Secret manquant : ${name}`);
  return value;
}
