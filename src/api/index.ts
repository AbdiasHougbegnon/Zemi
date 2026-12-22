import { createClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';
import { env, isLive } from '@/lib/env';
import { sessionStorage } from '@/lib/session-storage';
import { createDemoApi } from './demo';
import { createLiveApi } from './live';
import type { Api } from './types';

function connect(): Api {
  const db = createClient(env.supabaseUrl, env.supabaseKey, {
    auth: { storage: sessionStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
  if (Platform.OS !== 'web') {
    // La session ne se renouvelle que lorsque l'application est à l'écran.
    AppState.addEventListener('change', (state) => {
      if (state === 'active') void db.auth.startAutoRefresh();
      else void db.auth.stopAutoRefresh();
    });
  }
  return createLiveApi(db, async (uri) => (await fetch(uri)).arrayBuffer());
}

/** Le seul point d'accès aux données. Sans réglages dans .env, tout est fictif. */
export const api: Api = isLive ? connect() : createDemoApi();
