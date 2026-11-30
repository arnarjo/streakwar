-- Older social accounts can authenticate successfully even if their profile is missing.
create or replace function streakwar_private.restore_social_profile_on_sign_in()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.banned_until > now()
     or exists (select 1 from public.profiles where id = new.id)
     or not exists (
       select 1 from auth.identities
       where user_id = new.id and provider in ('google', 'facebook')
     ) then
    return new;
  end if;

  -- Keep existing profile data intact and retry if a generated handle is already taken.
  loop
    insert into public.profiles (id, username)
    values (new.id, 'runner_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))
    on conflict do nothing;
    exit when found or exists (select 1 from public.profiles where id = new.id);
  end loop;
  return new;
end;
$$;

revoke all on function streakwar_private.restore_social_profile_on_sign_in() from public, anon, authenticated;

create trigger restore_social_profile_on_sign_in
after update of last_sign_in_at on auth.users
for each row
when (new.last_sign_in_at is not null
      and new.last_sign_in_at is distinct from old.last_sign_in_at
      and new.deleted_at is null and not new.is_anonymous)
execute function streakwar_private.restore_social_profile_on_sign_in();
