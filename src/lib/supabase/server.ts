import { createClient, type SupabaseClient } from '@supabase/supabase-js';

interface CloudflareContextShape {
  env?: Record<string, unknown>;
}

const CLOUDFLARE_CONTEXT_SYMBOL = Symbol.for('__cloudflare-context__');

let testSupabaseClient: SupabaseClient | null = null;

/**
 * Overrides the Supabase client instance in unit tests.
 */
export const _setSupabaseClientForTests = (client: any | null) => {
  testSupabaseClient = client as SupabaseClient | null;
};

function readServerEnv(name: string): string {
  const cfCtx = (globalThis as Record<symbol, CloudflareContextShape | undefined>)[
    CLOUDFLARE_CONTEXT_SYMBOL
  ];
  const cfValue = cfCtx?.env?.[name];
  const raw =
    typeof cfValue === 'string'
      ? cfValue
      : typeof process !== 'undefined' && process.env
        ? process.env[name]
        : undefined;

  if (!raw) return '';
  return raw.trim().replace(/^(["'])(.*)\1$/, '$2').trim();
}

export const getServiceSupabase = () => {
  if (testSupabaseClient) {
    return testSupabaseClient;
  }

  const supabaseUrl =
    readServerEnv('NEXT_PUBLIC_SUPABASE_URL') || readServerEnv('SUPABASE_URL');
  const supabaseServiceRoleKey =
    readServerEnv('SUPABASE_SERVICE_ROLE_KEY') || readServerEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY');

  if (!supabaseUrl || !supabaseServiceRoleKey) {
    throw new Error('Supabase server configuration is missing (SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY).');
  }

  return createClient(supabaseUrl, supabaseServiceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  });
};
