-- Supabase Auth runs its user trigger with a schema-limited search path.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_base text;
  v_username text;
  v_attempts integer := 0;
begin
  v_base := coalesce(new.raw_user_meta_data->>'username', split_part(new.email, '@', 1));
  if v_base is null or length(trim(v_base)) = 0 then
    v_base := 'user';
  end if;

  v_username := v_base;
  while exists (select 1 from public.profiles where username = v_username) and v_attempts < 10 loop
    v_username := v_base || '_' || substr(md5(random()::text), 1, 4);
    v_attempts := v_attempts + 1;
  end loop;

  begin
    insert into public.profiles (id, username, full_name)
    values (new.id, v_username, coalesce(new.raw_user_meta_data->>'full_name', ''));
  exception when unique_violation then
    -- Lost a race on the username; retry once with a longer random suffix.
    insert into public.profiles (id, username, full_name)
    values (new.id, v_base || '_' || substr(md5(random()::text), 1, 8),
      coalesce(new.raw_user_meta_data->>'full_name', ''));
  end;

  return new;
end;
$function$;
