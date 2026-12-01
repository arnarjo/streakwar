import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.103.0';

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

export function serveChallengeRotation() {
  Deno.serve(async request => {
    if (request.method !== 'POST' && request.method !== 'GET') {
      return new Response('Method not allowed', { status: 405 });
    }
    const token = Deno.env.get('CRON_SECRET');
    if (!token) return new Response('Service unavailable', { status: 503 });
    if (request.headers.get('Authorization') !== `Bearer ${token}`) {
      return new Response('Unauthorized', { status: 401 });
    }

    // Both endpoints share the transaction used by the database schedule.
    const { error } = await supabase.rpc('process_recurring_challenges');
    if (error) {
      console.error('Challenge renewal failed', error.code);
      return Response.json({ ok: false, error: 'Challenge renewal failed' }, { status: 500 });
    }
    return Response.json({ ok: true });
  });
}
