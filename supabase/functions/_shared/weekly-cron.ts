import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.103.0';

type WeeklyJob = 'weekly-league-reset' | 'weekly-recap-notification';
type Push = { id: number; push_token: string; title: string; body: string };
type PushState = 'pending' | 'accepted' | 'failed' | 'uncertain';

async function sendPushBatch(pushes: Push[], recapWeek?: string): Promise<PushState[]> {
  try {
    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(8_000),
      body: JSON.stringify(pushes.map(({ push_token, title, body }) => ({
        to: push_token, title, body, sound: 'default',
        ...(recapWeek ? { data: { screen: 'WeeklyRecap', week: recapWeek } } : {}),
      }))),
    });
    if (response.status === 429) return pushes.map(() => 'pending');
    if (!response.ok) return pushes.map(() => response.status < 500 ? 'failed' : 'uncertain');

    const { data: tickets } = await response.json();
    if (!Array.isArray(tickets) || tickets.length !== pushes.length) return pushes.map(() => 'uncertain');
    return tickets.map(ticket => {
      if (ticket?.status === 'ok') return 'accepted';
      if (ticket?.details?.error === 'MessageRateExceeded') return 'pending';
      return ticket?.status === 'error' ? 'failed' : 'uncertain';
    });
  } catch {
    // A timeout or connection drop can happen after Expo accepted the request.
    return pushes.map(() => 'uncertain');
  }
}

export function serveWeeklyJob(job: WeeklyJob) {
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  Deno.serve(async request => {
    if (request.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405 });
    const token = request.headers.get('x-streakwar-cron-token');
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    try {
      const { data: allowed, error: authError } = await supabase.rpc('verify_streakwar_weekly_cron', { p_token: token });
      if (authError) throw authError;
      if (!allowed) return Response.json({ error: 'Unauthorized' }, { status: 401 });
      const body = await request.json().catch(() => null);
      if (body?.probe === true) return Response.json({ ok: true, job, probe: true });

      const { data: week, error: prepareError } = await supabase.rpc('prepare_streakwar_weekly_job', { p_job: job });
      if (prepareError || typeof week !== 'string') throw prepareError ?? new Error('Invalid week');
      // The queue is keyed by the Monday of the job. The recap covers the seven days before it.
      const recapWeek = job === 'weekly-recap-notification'
        ? new Date(Date.parse(week + 'T00:00:00Z') - 7 * 86_400_000).toISOString().slice(0, 10)
        : undefined;

      const deadline = Date.now() + 35_000;
      let accepted = 0;
      let failed = 0;
      let uncertain = 0;
      let pending = 0;
      let drained = false;
      while (Date.now() < deadline) {
        const { data: rows, error: claimError } = await supabase.rpc('claim_streakwar_weekly_pushes', { p_job: job, p_week: week });
        if (claimError) throw claimError;
        const pushes = (rows ?? []) as Push[];
        if (!pushes.length) {
          drained = true;
          break;
        }
        const states = await sendPushBatch(pushes, recapWeek);
        const { error: finishError } = await supabase.rpc('finish_streakwar_weekly_pushes', {
          p_results: pushes.map(({ id }, index) => ({ id, state: states[index] })),
        });
        if (finishError) throw finishError;
        for (const state of states) {
          if (state === 'accepted') accepted++;
          else if (state === 'failed') failed++;
          else if (state === 'uncertain') uncertain++;
          else pending++;
        }
      }

      return Response.json({ ok: true, week, accepted, failed, uncertain, pending }, { status: drained && pending === 0 ? 200 : 202 });
    } catch (error) {
      console.error('Weekly job failed', job, error instanceof Error ? error.name : 'database error');
      return Response.json({ error: 'Weekly job failed' }, { status: 500 });
    }
  });
}
