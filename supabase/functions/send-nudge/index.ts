import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type',
};

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return new Response('Unauthorized', { status: 401 });

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  const { data: { user } } = await supabase.auth.getUser(authHeader.replace('Bearer ', ''));
  if (!user) return new Response('Unauthorized', { status: 401 });

  const body = await req.json().catch(() => null);
  const receiver_id = body?.receiver_id;
  const emoji = typeof body?.emoji === 'string' && ['🔥', '💪', '👏', '😂'].includes(body.emoji) ? body.emoji : null;
  if (typeof receiver_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(receiver_id)) {
    return new Response('Invalid receiver', { status: 400 });
  }

  const sender_id = user.id;
  if (sender_id === receiver_id) return new Response('Cannot nudge yourself', { status: 400 });

  const { data: canSend, error: permissionError } = await supabase.rpc('can_send_nudge', {
    p_sender: sender_id, p_receiver: receiver_id,
  });
  if (permissionError || canSend !== true) return new Response('Cannot nudge this user', { status: 403 });

  const { data: sender } = await supabase
    .from('profiles')
    .select('full_name, username')
    .eq('id', sender_id)
    .single();

  const senderName = sender?.full_name ?? sender?.username ?? 'Someone';
  const notifBody = emoji
    ? `${senderName} sent you ${emoji}`
    : `${senderName} is cheering you on! ðŸ’ª`;

  const message = emoji ? `${senderName} sent you ${emoji}` : `Get moving! ðŸ’ª`;

  const { error: insertError } = await supabase.from('nudges').insert({ sender_id, receiver_id, message, emoji });
  if (insertError) {
    const duplicate = insertError.code === '23505';
    return Response.json({ error: duplicate ? 'already_nudged_today' : 'nudge_failed' }, {
      status: duplicate ? 429 : 500, headers: corsHeaders,
    });
  }

  const { data: receiverToken } = await supabase
    .from('user_device_tokens')
    .select('push_token')
    .eq('user_id', receiver_id)
    .maybeSingle();

  if (receiverToken?.push_token) {
    await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({
        to: receiverToken.push_token,
        title: emoji ? `${emoji} Reaction` : 'ðŸ’ª Nudge!',
        body: notifBody,
        data: { type: 'nudge' },
        sound: 'default',
      }),
    });
  }

  return new Response(
    JSON.stringify({ success: true }),
    { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
  );
});
