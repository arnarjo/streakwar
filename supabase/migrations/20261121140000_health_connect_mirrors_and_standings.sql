-- Client grouping covers a single read. This also covers a second device, a late
-- import, and two requests that independently choose different native records.
create index workout_posts_hc_roots_by_day on public.workout_posts (user_id, workout_date)
  where source = 'health_connect' and parent_workout_id is null;

create function streakwar_private.skip_health_connect_mirror()
returns trigger language plpgsql volatile security invoker set search_path = pg_catalog, pg_temp as $$
declare
  key_pattern constant text := '^hc_session:([0-9]{1,4}):([0-9]{1,13}):([0-9]{1,13})$';
  parts text[] := regexp_match(new.external_activity_id, key_pattern);
  start_ms bigint;
  end_ms bigint;
begin
  if parts is null then return new; end if;
  start_ms := parts[2]::bigint;
  end_ms := parts[3]::bigint;
  if end_ms <= start_ms then return new; end if;

  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 2411));
  if exists (
    select 1 from public.workout_posts w
    cross join lateral regexp_match(w.external_activity_id, key_pattern) as parsed(key)
    where w.user_id = new.user_id and w.source = 'health_connect' and w.parent_workout_id is null
      and w.workout_date between new.workout_date - 2 and new.workout_date + 2
      and key[1] = parts[1]
      and abs(key[2]::bigint - start_ms) <= 60000
      and abs(key[3]::bigint - end_ms) <= 60000
      and (least(key[3]::bigint, end_ms) - greatest(key[2]::bigint, start_ms)) * 10
          >= greatest(key[3]::bigint - key[2]::bigint, end_ms - start_ms) * 9
  ) then return null; end if;
  return new;
end;
$$;
revoke all on function streakwar_private.skip_health_connect_mirror() from public, anon, authenticated;

create trigger skip_health_connect_mirror before insert on public.workout_posts
for each row when (new.source = 'health_connect' and new.parent_workout_id is null
                   and left(new.external_activity_id, 11) = 'hc_session:')
execute function streakwar_private.skip_health_connect_mirror();

create index challenge_participants_standings_order
  on public.challenge_participants (challenge_id, score desc, joined_at, id);

-- Older clients used different labels for these numeric SDK codes. Correct
-- only their known old label when the original native type is still recorded.
update public.workout_posts w set activity_type = mapping.correct_label
from (values
  ('27', 'hiit', 'sport'), ('36', 'other', 'hiit'), ('38', 'hiit', 'sport'),
  ('44', 'lift', 'sport'), ('62', 'lift', 'sport'), ('70', 'other', 'lift'),
  ('73', 'other', 'swim'), ('75', 'swim', 'sport'), ('81', 'other', 'lift')
) as mapping(code, old_label, correct_label)
where w.source = 'health_connect' and w.activity_type = mapping.old_label
  and w.external_activity_id ~ '^hc_session:[0-9]{1,4}:[0-9]{1,13}:[0-9]{1,13}$'
  and split_part(w.external_activity_id, ':', 2) = mapping.code;
