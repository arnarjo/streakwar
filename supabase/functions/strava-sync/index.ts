import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.119.2';

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const db = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const clientId = Deno.env.get('STRAVA_CLIENT_ID');
const clientSecret = Deno.env.get('STRAVA_CLIENT_SECRET');
const callback = `${supabaseUrl}/functions/v1/strava-sync`;
const appReturn = 'streakwar://strava-auth';
const encoder = new TextEncoder();

function json(body: object, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function stateKey() {
  return crypto.subtle.importKey('raw', encoder.encode(clientSecret), { name: 'HMAC', hash: 'SHA-256' },
    false, ['sign', 'verify']);
}

async function signState(key: CryptoKey, value: string) {
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(value));
  return Array.from(new Uint8Array(mac), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function makeState(userId: string) {
  const payload = `${Date.now()}.${crypto.randomUUID()}`;
  const key = await stateKey();
  const relay = await signState(key, `strava-relay:${payload}`);
  const owner = await signState(key, `strava-owner:${userId}:${payload}.${relay}`);
  return `${payload}.${relay}.${owner}`;
}

async function validState(state: string, userId?: string) {
  const parts = state.match(/^(\d{13})\.([0-9a-f-]{36})\.([0-9a-f]{64})\.([0-9a-f]{64})$/);
  if (!parts) return false;
  const [, issued, nonce, relay, owner] = parts;
  const age = Date.now() - Number(issued);
  if (age < 0 || age > 10 * 60_000) return false;
  const mac = userId ? owner : relay;
  const input = userId ? `strava-owner:${userId}:${issued}.${nonce}.${relay}` : `strava-relay:${issued}.${nonce}`;
  const signature = Uint8Array.from(mac.match(/../g)!, byte => parseInt(byte, 16));
  return crypto.subtle.verify('HMAC', await stateKey(), signature, encoder.encode(input));
}

function redirectToApp(params: Record<string, string>) {
  return new Response(null, { status: 302, headers: {
    Location: `${appReturn}?${new URLSearchParams(params)}`,
    'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
  } });
}

function requestToken(params: Record<string, string>) {
  return fetch('https://www.strava.com/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: clientId!, client_secret: clientSecret!, ...params }),
    signal: AbortSignal.timeout(10_000),
  });
}

function canReadActivity(scope: unknown) {
  return typeof scope === 'string' && scope.split(/[ ,]+/).includes('activity:read');
}

function parseTokens(body: { access_token?: unknown; refresh_token?: unknown; expires_at?: unknown }) {
  if (typeof body.access_token !== 'string' || !body.access_token ||
      typeof body.refresh_token !== 'string' || !body.refresh_token ||
      typeof body.expires_at !== 'number' || !Number.isFinite(body.expires_at)) {
    throw new Error('Incomplete token response');
  }
  return { access: body.access_token, refresh: body.refresh_token, expiresAt: new Date(body.expires_at * 1000).toISOString() };
}

const activityTypes: Record<string, string> = {
  Run: 'run', TrailRun: 'run', VirtualRun: 'run', Walk: 'walk', Hike: 'walk',
  Ride: 'cycle', MountainBikeRide: 'cycle', GravelRide: 'cycle', VirtualRide: 'cycle', EBikeRide: 'cycle',
  Swim: 'swim', WeightTraining: 'lift', Crossfit: 'lift', Yoga: 'yoga', HIIT: 'hiit',
};

function toWorkout(activity: Record<string, unknown>) {
  const date = typeof activity.start_date_local === 'string' ? activity.start_date_local.slice(0, 10) : '';
  const id = activity.id;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Incomplete activity response');
  }
  const type = String(activity.sport_type ?? activity.type);
  const seconds = Number(activity.moving_time);
  const meters = Number(activity.distance);
  return {
    external_activity_id: `strava_${id}`,
    activity_type: Object.hasOwn(activityTypes, type) ? activityTypes[type] : 'other',
    workout_date: date,
    duration_minutes: Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds / 60) || null : null,
    distance_km: Number.isFinite(meters) && meters > 0 ? Math.round(meters / 10) / 100 : null,
  };
}

async function clearConnection(userId: string, claim: string | null = null) {
  const { data, error } = await db.rpc('clear_strava_connection', { p_user_id: userId, p_claim: claim });
  if (error) throw new Error('Could not clear link');
  return data === true;
}

type StravaClaim = {
  claim: string;
  access_token: string;
  refresh_token: string;
  token_expires_at: string | null;
};

async function withClaim(userId: string, disconnecting: boolean, action: (link: StravaClaim) => Promise<Response>) {
  const { data, error } = await db.rpc('claim_strava_sync', {
    p_user_id: userId, p_disconnect: disconnecting,
  }).maybeSingle();
  if (error) throw new Error('Could not claim connection');
  if (!data) return json({ status: disconnecting ? 'busy' : 'skipped' }, disconnecting ? 409 : 200);
  const link = data as StravaClaim;
  try {
    return await action(link);
  } finally {
    await db.rpc('release_strava_claim', { p_user_id: userId, p_claim: link.claim });
  }
}

function disconnect(userId: string) {
  return withClaim(userId, true, async link => {
    const response = await fetch('https://www.strava.com/oauth/revoke', {
      method: 'POST',
      headers: { Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}` },
      body: new URLSearchParams({ token: link.refresh_token || link.access_token,
        token_type_hint: link.refresh_token ? 'refresh_token' : 'access_token' }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return json({ status: 'revocation_unavailable' }, 502);
    const cleared = await clearConnection(userId, link.claim);
    return cleared ? json({ status: 'disconnected' }) : json({ status: 'busy' }, 409);
  });
}

async function importActivities(userId: string, link: StravaClaim) {
  const claim = link.claim;
  let access = link.access_token;
  if (!link.token_expires_at || Date.parse(link.token_expires_at) <= Date.now() + 60_000) {
    const response = await requestToken({ grant_type: 'refresh_token', refresh_token: link.refresh_token });
    if (!response.ok) {
      const problem = await response.json().catch(() => null);
      if (response.status === 401 || (response.status === 400 && Array.isArray(problem?.errors) &&
          problem.errors.some((item: { field?: string; code?: string }) => item.field === 'refresh_token' && item.code === 'invalid'))) {
        await clearConnection(userId, claim);
        return json({ status: 'disconnected' });
      }
      return json({ status: 'unavailable' }, 502);
    }
    const refreshed = parseTokens(await response.json());
    const saved = await db.rpc('save_strava_refresh', { p_user_id: userId, p_claim: claim,
      p_access: refreshed.access, p_refresh: refreshed.refresh, p_expires_at: refreshed.expiresAt });
    if (saved.error) throw new Error('Could not save refreshed token');
    if (!saved.data) return json({ status: 'skipped' });
    access = refreshed.access;
  }

  // Fetch a little extra on either side of the local-date boundary before reconciling the last week.
  const from = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10);
  const after = Math.floor(Date.parse(from) / 1000) - 86_400;
  const workouts = new Map<string, ReturnType<typeof toWorkout>>();
  const perPage = 200;
  for (let page = 1; page <= 5; page++) {
    const url = new URL('https://www.strava.com/api/v3/athlete/activities');
    url.search = new URLSearchParams({ after: String(after), per_page: String(perPage), page: String(page) }).toString();
    const response = await fetch(url, { headers: { Authorization: `Bearer ${access}` }, signal: AbortSignal.timeout(10_000) });
    if (response.status === 401) {
      await clearConnection(userId, claim);
      return json({ status: 'disconnected' });
    }
    if (!response.ok) return json({ status: 'unavailable' }, response.status === 429 ? 429 : 502);
    const activities = await response.json();
    if (!Array.isArray(activities)) throw new Error('Incomplete activity list');
    for (const activity of activities) {
      const workout = toWorkout(activity);
      if (workout.workout_date >= from) workouts.set(workout.external_activity_id, workout);
    }
    if (activities.length === 0) {
      const saved = await db.rpc('finish_strava_sync', { p_user_id: userId, p_claim: claim,
        p_from: from, p_workouts: [...workouts.values()] });
      if (saved.error) throw new Error('Could not save activities');
      return json({ status: saved.data ? 'synced' : 'skipped' });
    }
  }
  return json({ status: 'unavailable' }, 502);
}

function syncActivities(userId: string) {
  return withClaim(userId, false, link => importActivities(userId, link));
}

async function exchangeCode(userId: string, state: string, ticket: string) {
  const pending = await db.rpc('claim_strava_exchange', { p_user_id: userId });
  if (pending.error) throw new Error('Could not reserve connection');
  if (typeof pending.data !== 'string') return json({ status: 'already_linked_or_busy' }, 409);
  const claim = pending.data;
  try {
    const handoff = await db.rpc('consume_strava_oauth_return', { p_ticket: ticket, p_state: state });
    if (handoff.error || typeof handoff.data !== 'string') return json({ status: 'invalid_response' }, 400);
    const response = await requestToken({ grant_type: 'authorization_code', code: handoff.data });
    if (!response.ok) return json({ status: 'exchange_failed' }, 502);
    const payload = await response.json();
    if (!canReadActivity(payload.scope)) return json({ status: 'invalid_scope' }, 400);
    if (!Number.isSafeInteger(payload.athlete?.id) || payload.athlete.id < 1) throw new Error('Missing athlete');
    const tokens = parseTokens(payload);
    const saved = await db.rpc('save_strava_connection', { p_user_id: userId, p_claim: claim,
      p_athlete_id: String(payload.athlete.id), p_access: tokens.access, p_refresh: tokens.refresh,
      p_expires_at: tokens.expiresAt });
    if (saved.error) throw new Error('Could not save connection');
    return saved.data ? json({ status: 'connected' }) : json({ status: 'already_linked' }, 409);
  } finally {
    await db.rpc('release_strava_claim', { p_user_id: userId, p_claim: claim });
  }
}

Deno.serve(async request => {
  try {
    if (!clientId || !clientSecret) return json({ status: 'unavailable' }, 503);
    if (request.method === 'GET') {
      const params = new URL(request.url).searchParams;
      const state = params.get('state') ?? '';
      if (!await validState(state)) return json({ status: 'invalid_state' }, 400);
      if (params.get('error') === 'access_denied') return redirectToApp({ error: 'access_denied' });
      const code = params.get('code') ?? '';
      if (!code || code.length > 512 || !canReadActivity(params.get('scope'))) {
        return redirectToApp({ error: 'invalid_response' });
      }
      const saved = await db.rpc('save_strava_oauth_return', { p_state: state, p_code: code });
      if (saved.error || typeof saved.data !== 'string') return redirectToApp({ error: 'invalid_response' });
      return redirectToApp({ state, ticket: saved.data });
    }
    if (request.method !== 'POST') return json({ status: 'wrong_method' }, 405);
    const cronToken = request.headers.get('x-streakwar-strava-token');
    if (cronToken) {
      if (!/^[0-9a-f]{64}$/.test(cronToken)) return json({ status: 'unauthorized' }, 401);
      const { data, error } = await db.rpc('strava_connections_due', { p_token: cronToken });
      if (error) throw new Error('Could not check scheduled syncs');
      const due = (data ?? []) as { user_id: string }[];
      const results = await Promise.allSettled(due.map(link => syncActivities(link.user_id)));
      const failed = results.filter(result => result.status === 'rejected' || !result.value.ok).length;
      return json({ checked: due.length, failed }, failed ? 502 : 200);
    }
    const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return json({ status: 'unauthorized' }, 401);
    const { data: { user }, error } = await db.auth.getUser(token);
    if (error || !user) return json({ status: 'unauthorized' }, 401);
    const body = await request.json().catch(() => null);
    if (body?.action === 'authorize') {
      const state = await makeState(user.id);
      const url = new URL('https://www.strava.com/oauth/authorize');
      url.search = new URLSearchParams({ client_id: clientId, redirect_uri: callback,
        response_type: 'code', scope: 'activity:read', approval_prompt: 'force', state }).toString();
      return json({ url: url.href, state });
    }
    if (body?.action === 'exchange') {
      if (typeof body.state !== 'string' || !await validState(body.state, user.id) ||
          typeof body.ticket !== 'string' || !/^[0-9a-f-]{36}$/.test(body.ticket)) {
        return json({ status: 'invalid_response' }, 400);
      }
      return await exchangeCode(user.id, body.state, body.ticket);
    }
    if (body?.action === 'sync') return await syncActivities(user.id);
    if (body?.action === 'disconnect') return await disconnect(user.id);
    return json({ status: 'invalid_action' }, 400);
  } catch {
    return json({ status: 'unavailable' }, 500);
  }
});
