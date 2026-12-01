-- Keep the welcome grant across renewals, expiration and resubscription.
create table streakwar_private.pro_welcome_freezes (
  user_id uuid primary key references public.profiles(id) on delete cascade
);

alter table streakwar_private.pro_welcome_freezes enable row level security;
revoke all on table streakwar_private.pro_welcome_freezes from public, anon, authenticated;
grant usage on schema streakwar_private to service_role;
grant select, insert on table streakwar_private.pro_welcome_freezes to service_role;

create function public.activate_revenuecat_pro(
  p_user_id uuid,
  p_expires_at timestamptz,
  p_initial_purchase boolean
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_new_credit boolean := false;
begin
  if p_expires_at <= now() then return true; end if;

  -- Serialize activation and the welcome grant for this profile.
  perform id from public.profiles where id = p_user_id for update;
  if not found then return false; end if;

  if p_initial_purchase then
    insert into streakwar_private.pro_welcome_freezes (user_id)
    values (p_user_id) on conflict (user_id) do nothing;
    v_new_credit := found;
  end if;

  update public.profiles
  set pro_expires_at = case
        when is_pro and p_expires_at is not null and pro_expires_at is null then null
        when is_pro and pro_expires_at > p_expires_at then pro_expires_at
        else p_expires_at
      end,
      is_pro = true,
      streak_freeze_credits = case
        when v_new_credit then greatest(streak_freeze_credits, 1)
        else streak_freeze_credits
      end
  where id = p_user_id;
  return true;
end;
$$;

revoke execute on function public.activate_revenuecat_pro(uuid, timestamptz, boolean)
  from public, anon, authenticated;
grant execute on function public.activate_revenuecat_pro(uuid, timestamptz, boolean) to service_role;
