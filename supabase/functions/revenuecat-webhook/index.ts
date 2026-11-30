import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const ACTIVATE_EVENTS = new Set(['INITIAL_PURCHASE', 'RENEWAL', 'PRODUCT_CHANGE', 'UNCANCELLATION', 'SUBSCRIPTION_EXTENDED']);

serve(async (req) => {
  const secret = Deno.env.get('REVENUECAT_WEBHOOK_SECRET') ?? '';
  const authHeader = req.headers.get('Authorization') ?? '';

  if (!secret || authHeader !== `Bearer ${secret}`) {
    return new Response('Unauthorized', { status: 401 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return new Response('Bad Request', { status: 400 });
  }

  const event = body?.event;
  const userId: string | undefined = event?.app_user_id;
  const eventType: string | undefined = event?.type;

  if (typeof userId !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(userId)
    || !eventType || !(event.entitlement_ids?.includes('pro') || event.entitlement_id === 'pro')) {
    return new Response('OK', { status: 200 });
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  );

  const expiryMs = eventType === 'BILLING_ISSUE' ? event.grace_period_expiration_at_ms : event.expiration_at_ms;
  const expiry = typeof expiryMs === 'number' && Number.isFinite(new Date(expiryMs).getTime())
    ? new Date(expiryMs).toISOString() : null;

  let update;
  if (ACTIVATE_EVENTS.has(eventType)) {
    if (expiryMs != null && (!expiry || expiryMs <= Date.now())) return new Response('OK');
    const { data: activated, error } = await supabase.rpc('activate_revenuecat_pro', {
      p_user_id: userId,
      p_expires_at: expiry,
      p_initial_purchase: eventType === 'INITIAL_PURCHASE',
    });
    if (error || !activated) return new Response('Could not activate subscription', { status: 503 });
  } else if (eventType === 'EXPIRATION') {
    update = supabase.from('profiles').update({ is_pro: false, pro_expires_at: null }).eq('id', userId);
    if (expiry && event.expiration_reason !== 'CUSTOMER_SUPPORT') update = update.lte('pro_expires_at', expiry);
  } else if (eventType === 'BILLING_ISSUE' && expiry) {
    update = supabase.from('profiles').update({ pro_expires_at: expiry })
      .eq('id', userId).eq('is_pro', true).lt('pro_expires_at', expiry);
  }
  if (update && (await update).error) return new Response('Could not save subscription', { status: 503 });
  return new Response('OK');
});
