-- The roster contains normalized email fingerprints. It is never exposed to app clients.
create table streakwar_private.alpha_pro_testers (
  email_sha256 text primary key check (email_sha256 ~ '^[0-9a-f]{64}$')
);

create table streakwar_private.alpha_pro_campaign (
  singleton boolean primary key check (singleton),
  active boolean not null default false,
  ends_at timestamptz
);

insert into streakwar_private.alpha_pro_campaign (singleton) values (true);

create table streakwar_private.alpha_pro_freezes_used (
  email_sha256 text primary key check (email_sha256 ~ '^[0-9a-f]{64}$')
);

alter table streakwar_private.alpha_pro_testers enable row level security;
alter table streakwar_private.alpha_pro_campaign enable row level security;
alter table streakwar_private.alpha_pro_freezes_used enable row level security;
revoke all on streakwar_private.alpha_pro_testers, streakwar_private.alpha_pro_campaign,
  streakwar_private.alpha_pro_freezes_used from public, anon, authenticated;

create function streakwar_private.alpha_tester_fingerprint()
returns text
language sql stable security definer
set search_path = ''
as $$
    select t.email_sha256
    from auth.identities i
    join streakwar_private.alpha_pro_testers t
      on t.email_sha256 = encode(sha256(convert_to(lower(btrim(i.email)), 'UTF8')), 'hex')
    cross join streakwar_private.alpha_pro_campaign c
    where i.user_id = (select auth.uid())
      and i.provider = 'google'
      and i.identity_data ->> 'email_verified' = 'true'
      and lower(btrim(i.email)) = lower(btrim((select auth.jwt()) ->> 'email'))
      and coalesce((select auth.jwt()) -> 'amr', '[]'::jsonb) @> '[{"method":"oauth"}]'::jsonb
      and c.active and (c.ends_at is null or c.ends_at > now())
$$;

revoke execute on function streakwar_private.alpha_tester_fingerprint() from public, anon, authenticated;

create function streakwar_private.has_alpha_pro()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select streakwar_private.alpha_tester_fingerprint() is not null
$$;

create function streakwar_private.has_pro_access()
returns boolean
language sql stable security invoker
set search_path = ''
as $$
  select (select streakwar_private.has_alpha_pro()) or exists (
    select 1 from public.profiles
    where id = (select auth.uid())
      and is_pro and (pro_expires_at is null or pro_expires_at > now())
  )
$$;

create function streakwar_private.my_alpha_pro()
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'enabled', true,
    'freeze_available', not exists (
      select 1 from streakwar_private.alpha_pro_freezes_used
      where email_sha256 = streakwar_private.alpha_tester_fingerprint()
    )
  )
  where (select streakwar_private.has_alpha_pro())
$$;

create function public.my_alpha_pro()
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  select streakwar_private.my_alpha_pro()
$$;

revoke execute on function streakwar_private.has_alpha_pro(), streakwar_private.has_pro_access(),
  streakwar_private.my_alpha_pro(), public.my_alpha_pro() from public, anon;
grant execute on function streakwar_private.has_alpha_pro(), streakwar_private.has_pro_access(),
  streakwar_private.my_alpha_pro(), public.my_alpha_pro() to authenticated;

alter policy "public_challenge_requires_pro" on public.fitness_challenges
  with check (not is_public or (select streakwar_private.has_pro_access()));
alter policy user_challenge_creation_guard on public.fitness_challenges
  with check (
    created_by = (select auth.uid()) and not is_global
    and (not is_public or (select streakwar_private.has_pro_access()))
  );

create function streakwar_private.consume_streak_freeze(p_user_id uuid, p_include_alpha boolean)
returns boolean language plpgsql security definer
set search_path = ''
as $$
declare
  v_today date := current_date;
  v_streak public.user_streaks%rowtype;
  v_alpha_used boolean := false;
  v_tester_fingerprint text;
begin
  if (select auth.uid()) is distinct from p_user_id then raise exception 'unauthorized'; end if;

  -- A single profile lock makes repeated and concurrent uses observe the same credit balance.
  perform 1 from public.profiles where id = p_user_id for update;
  if not found or exists (
    select 1 from public.streak_freeze_uses where user_id = p_user_id and freeze_date = v_today
  ) then return false; end if;

  if p_include_alpha then v_tester_fingerprint := streakwar_private.alpha_tester_fingerprint(); end if;
  if v_tester_fingerprint is not null then
    insert into streakwar_private.alpha_pro_freezes_used (email_sha256) values (v_tester_fingerprint)
    on conflict (email_sha256) do nothing;
    v_alpha_used := found;
  end if;

  if not v_alpha_used then
    update public.profiles
    set streak_freeze_credits = streak_freeze_credits - 1
    where id = p_user_id and is_pro and (pro_expires_at is null or pro_expires_at > now())
      and streak_freeze_credits > 0;
    if not found then return false; end if;
  end if;

  insert into public.streak_freeze_uses (user_id, freeze_date) values (p_user_id, v_today);

  select * into v_streak from public.user_streaks where user_id = p_user_id;
  insert into public.user_streaks (user_id, current_streak, longest_streak, last_active_date, updated_at)
  values (p_user_id, coalesce(v_streak.current_streak, 1), coalesce(v_streak.longest_streak, 1), v_today, now())
  on conflict (user_id) do update
    set last_active_date = excluded.last_active_date, updated_at = excluded.updated_at;
  return true;
end;
$$;

-- The existing automatic decay flow may spend paid credits. Alpha's one credit is used in Profile.
create or replace function public.use_streak_freeze(p_user_id uuid)
returns boolean language sql security invoker
set search_path = ''
as $$
  select streakwar_private.consume_streak_freeze(p_user_id, false)
$$;

create function public.use_alpha_streak_freeze(p_user_id uuid)
returns boolean language sql security invoker
set search_path = ''
as $$
  select streakwar_private.consume_streak_freeze(p_user_id, true)
$$;

revoke execute on function streakwar_private.consume_streak_freeze(uuid, boolean),
  public.use_streak_freeze(uuid), public.use_alpha_streak_freeze(uuid) from public, anon;
grant execute on function streakwar_private.consume_streak_freeze(uuid, boolean),
  public.use_streak_freeze(uuid), public.use_alpha_streak_freeze(uuid) to authenticated;
