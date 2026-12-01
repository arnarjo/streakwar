import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.103.0';

const url = Deno.env.get('SUPABASE_URL')!;
const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const response = (status: number, error?: string) =>
  Response.json(error ? { error } : { deleted: true }, { status });

Deno.serve(async req => {
  if (req.method !== 'POST') return response(405, 'Method not allowed.');
  const token = req.headers.get('authorization')?.match(/^Bearer ([^ ]+)$/i)?.[1];
  if (!token) return response(401, 'Sign in before deleting an account.');

  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user || data.user.is_anonymous) return response(401, 'Sign in before deleting an account.');

  const body = await req.json().catch(() => null);
  if (body?.confirm !== 'DELETE') return response(400, 'Account deletion requires confirmation.');

  // The authenticated identity is the only account this endpoint can affect.
  const userId = data.user.id;
  let previousFirstPath: string | null = null;
  for (;;) {
    const { data: attachments, error: listError } = await admin.rpc('list_account_workout_attachments', {
      p_user_id: userId,
    });
    if (listError || !Array.isArray(attachments)) return response(500, 'Could not prepare account deletion.');
    if (!attachments.length) break;
    const firstPath = attachments[0].bucket_id + '/' + attachments[0].name;
    if (firstPath === previousFirstPath) return response(500, 'Could not remove workout attachments. Try again.');
    previousFirstPath = firstPath;

    const pathsByBucket = new Map<string, string[]>();
    for (const { bucket_id, name } of attachments) {
      const paths = pathsByBucket.get(bucket_id) ?? [];
      paths.push(name);
      pathsByBucket.set(bucket_id, paths);
    }
    for (const [bucket, paths] of pathsByBucket) {
      const { data: removed, error: removeError } = await admin.storage.from(bucket).remove(paths);
      if (removeError || !removed?.length) return response(500, 'Could not remove workout attachments. Try again.');
    }
  }

  const { error: deleteError } = await admin.auth.admin.deleteUser(userId);
  if (deleteError) return response(500, 'Could not delete your account. Try again.');
  return response(200);
});
