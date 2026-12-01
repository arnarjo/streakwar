create function streakwar_private.refresh_challenge_statuses_for_day(p_day date)
returns void language sql set search_path = '' as $$
  update public.fitness_challenges
  set status = case
    when start_date > p_day then 'upcoming'
    when end_date < p_day then 'completed'
    else 'active'
  end
  where (status <> 'completed' or end_date >= p_day)
    and status is distinct from case
      when start_date > p_day then 'upcoming'
      when end_date < p_day then 'completed'
      else 'active'
    end;
$$;

create or replace function public.refresh_challenge_statuses()
returns void language sql security definer set search_path = '' as $$
  select streakwar_private.refresh_challenge_statuses_for_day((now() at time zone 'UTC')::date);
$$;

insert into public.daily_mission_templates (name, description, scoring_modes, goal_label, sort_order)
values
  ('Step Day 👟', 'Aim for 8,000 steps today.', array['steps'], '8,000 steps', 1),
  ('Run or Walk Day 🏃', 'Run or walk 5 km today.', array['distance_km'], '5 km', 2),
  ('Workout Day 🔥', 'Complete one workout today.', array['workouts'], '1 workout', 3),
  ('Endurance Day 💪', 'Aim for a 30-minute workout today.', array['duration_min'], '30 min', 4),
  ('Walking Day 🚶', 'Aim for 10,000 steps today.', array['steps'], '10,000 steps', 5),
  ('Distance Day 📍', 'Cover 3 km in an activity you enjoy.', array['distance_km'], '3 km', 6),
  ('Power Day ⚡', 'Aim for 45 minutes of activity today.', array['duration_min'], '45 min', 7)
on conflict (sort_order) do nothing;

-- The duration missions use the same points rules shown on the challenge screen.
update public.daily_mission_templates set scoring_modes = array['duration_min'] where sort_order in (4, 7);

create function streakwar_private.ensure_official_challenges(p_day date)
returns void language plpgsql set search_path = '' as $$
declare
  week_start date := date_trunc('week', p_day::timestamp)::date;
begin
  -- Rotation can also run while a deployment or a manual retry is in progress.
  perform pg_advisory_xact_lock(15032026, 2);

  if not exists (
    select 1 from public.fitness_challenges
    where is_global and is_public and renewal_type = 'daily' and start_date = p_day
  ) then
    with templates as (
      select name, description, scoring_modes, row_number() over (order by sort_order, id) - 1 as template_index,
        count(*) over () as template_count
      from public.daily_mission_templates where is_active
    )
    insert into public.fitness_challenges (name, description, start_date, end_date, status, scoring_modes,
      backlog_days_allowed, is_public, is_global, renewal_type)
    select name, description, p_day, p_day, 'active', scoring_modes, 0, true, true, 'daily'
    from templates where template_index = mod(p_day - date '2025-01-01', template_count);
  end if;

  if not exists (
    select 1 from public.fitness_challenges
    where is_global and is_public and renewal_type = 'weekly'
      and start_date <= week_start and end_date >= week_start + 6
  ) then
    insert into public.fitness_challenges (name, description, start_date, end_date, status, scoring_modes,
      backlog_days_allowed, is_public, is_global, renewal_type)
    select t.name, t.description, week_start, week_start + 6, 'active', array[t.scoring_mode], 0, true, true, 'weekly'
    from (values
      (0, 'Step Sprint', 'Earn a point for every full 1,000 steps recorded this week.', 'steps'),
      (1, 'Active Days', 'Earn a point for each day you log a workout this week.', 'days_active'),
      (2, 'Go the Distance', 'Earn a point for every full kilometre recorded in a workout this week.', 'distance_km'),
      (3, 'Workout Week', 'Earn a point for each workout you log this week.', 'workouts')
    ) as t(template_index, name, description, scoring_mode)
    where t.template_index = mod((week_start - date '2025-01-06') / 7, 4);
  end if;
end;
$$;

-- Community renewals and official monthly series keep their existing rules.
create or replace function public.process_recurring_challenges()
returns void language plpgsql security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'UTC')::date;
  ch public.fitness_challenges%rowtype;
  next_start date;
  next_end date;
begin
  perform pg_advisory_xact_lock(15032026, 2);
  perform streakwar_private.refresh_challenge_statuses_for_day(today);
  perform streakwar_private.ensure_official_challenges(today);

  for ch in select * from public.fitness_challenges fc
    where (fc.renewal_type = 'monthly' or (fc.renewal_type = 'weekly' and not fc.is_global))
      and fc.status = 'completed'
      and not exists (select 1 from public.fitness_challenges child where child.parent_challenge_id = fc.id)
    order by fc.end_date, fc.id
  loop
    if ch.renewal_type = 'weekly' then
      next_start := ch.end_date + 1;
      next_end := ch.end_date + 7;
    else
      next_start := (date_trunc('month', ch.end_date::timestamp) + interval '1 month')::date;
      next_end := (date_trunc('month', next_start::timestamp) + interval '1 month' - interval '1 day')::date;
    end if;

    insert into public.fitness_challenges (
      name, description, cover_image_url, created_by, start_date, end_date, status, scoring_modes,
      points_per_workout, points_per_1000_steps, points_per_km, points_per_30min, custom_scoring,
      backlog_days_allowed, require_photo_proof, is_teams_mode, tie_break_rule, is_public, is_global,
      renewal_type, parent_challenge_id, max_participants
    ) values (
      ch.name, ch.description, ch.cover_image_url, ch.created_by, next_start, next_end,
      case when next_start > today then 'upcoming' when next_end < today then 'completed' else 'active' end,
      ch.scoring_modes, ch.points_per_workout, ch.points_per_1000_steps, ch.points_per_km, ch.points_per_30min,
      ch.custom_scoring, ch.backlog_days_allowed, ch.require_photo_proof, ch.is_teams_mode, ch.tie_break_rule,
      ch.is_public, ch.is_global, ch.renewal_type, ch.id, ch.max_participants
    );
  end loop;
end;
$$;

revoke execute on function streakwar_private.refresh_challenge_statuses_for_day(date),
  streakwar_private.ensure_official_challenges(date), public.refresh_challenge_statuses(),
  public.process_recurring_challenges() from public, anon, authenticated;
grant execute on function public.refresh_challenge_statuses(), public.process_recurring_challenges() to service_role;

do $$
begin
  if to_regclass('cron.job') is not null then
    perform cron.alter_job(jobid, command := 'select public.refresh_challenge_statuses();')
    from cron.job where jobname = 'update-challenge-status';
    perform cron.alter_job(jobid, schedule := '0 0 * * *', command := 'select public.process_recurring_challenges();')
    from cron.job where jobname = 'renew-challenges-daily';
  end if;
end;
$$;

select public.process_recurring_challenges();

create table streakwar_private.leaderboard_countries (
  code text primary key check (code ~ '^[A-Z]{2}$'),
  name text not null
);

-- ISO region codes from UN M49 and the IANA Subtag Registry, with English CLDR names.
insert into streakwar_private.leaderboard_countries (code, name) values
  ('AD', 'Andorra'), ('AE', 'United Arab Emirates'), ('AF', 'Afghanistan'), ('AG', 'Antigua & Barbuda'),
  ('AI', 'Anguilla'), ('AL', 'Albania'), ('AM', 'Armenia'), ('AO', 'Angola'),
  ('AQ', 'Antarctica'), ('AR', 'Argentina'), ('AS', 'American Samoa'), ('AT', 'Austria'),
  ('AU', 'Australia'), ('AW', 'Aruba'), ('AX', 'Åland Islands'), ('AZ', 'Azerbaijan'),
  ('BA', 'Bosnia & Herzegovina'), ('BB', 'Barbados'), ('BD', 'Bangladesh'), ('BE', 'Belgium'),
  ('BF', 'Burkina Faso'), ('BG', 'Bulgaria'), ('BH', 'Bahrain'), ('BI', 'Burundi'),
  ('BJ', 'Benin'), ('BL', 'St. Barthélemy'), ('BM', 'Bermuda'), ('BN', 'Brunei'),
  ('BO', 'Bolivia'), ('BQ', 'Caribbean Netherlands'), ('BR', 'Brazil'), ('BS', 'Bahamas'),
  ('BT', 'Bhutan'), ('BV', 'Bouvet Island'), ('BW', 'Botswana'), ('BY', 'Belarus'),
  ('BZ', 'Belize'), ('CA', 'Canada'), ('CC', 'Cocos (Keeling) Islands'), ('CD', 'Congo - Kinshasa'),
  ('CF', 'Central African Republic'), ('CG', 'Congo - Brazzaville'), ('CH', 'Switzerland'), ('CI', 'Côte d’Ivoire'),
  ('CK', 'Cook Islands'), ('CL', 'Chile'), ('CM', 'Cameroon'), ('CN', 'China'),
  ('CO', 'Colombia'), ('CR', 'Costa Rica'), ('CU', 'Cuba'), ('CV', 'Cape Verde'),
  ('CW', 'Curaçao'), ('CX', 'Christmas Island'), ('CY', 'Cyprus'), ('CZ', 'Czechia'),
  ('DE', 'Germany'), ('DJ', 'Djibouti'), ('DK', 'Denmark'), ('DM', 'Dominica'),
  ('DO', 'Dominican Republic'), ('DZ', 'Algeria'), ('EC', 'Ecuador'), ('EE', 'Estonia'),
  ('EG', 'Egypt'), ('EH', 'Western Sahara'), ('ER', 'Eritrea'), ('ES', 'Spain'),
  ('ET', 'Ethiopia'), ('FI', 'Finland'), ('FJ', 'Fiji'), ('FK', 'Falkland Islands'),
  ('FM', 'Micronesia'), ('FO', 'Faroe Islands'), ('FR', 'France'), ('GA', 'Gabon'),
  ('GB', 'United Kingdom'), ('GD', 'Grenada'), ('GE', 'Georgia'), ('GF', 'French Guiana'),
  ('GG', 'Guernsey'), ('GH', 'Ghana'), ('GI', 'Gibraltar'), ('GL', 'Greenland'),
  ('GM', 'Gambia'), ('GN', 'Guinea'), ('GP', 'Guadeloupe'), ('GQ', 'Equatorial Guinea'),
  ('GR', 'Greece'), ('GS', 'South Georgia & South Sandwich Islands'), ('GT', 'Guatemala'), ('GU', 'Guam'),
  ('GW', 'Guinea-Bissau'), ('GY', 'Guyana'), ('HK', 'Hong Kong SAR China'), ('HM', 'Heard & McDonald Islands'),
  ('HN', 'Honduras'), ('HR', 'Croatia'), ('HT', 'Haiti'), ('HU', 'Hungary'),
  ('ID', 'Indonesia'), ('IE', 'Ireland'), ('IL', 'Israel'), ('IM', 'Isle of Man'),
  ('IN', 'India'), ('IO', 'British Indian Ocean Territory'), ('IQ', 'Iraq'), ('IR', 'Iran'),
  ('IS', 'Iceland'), ('IT', 'Italy'), ('JE', 'Jersey'), ('JM', 'Jamaica'),
  ('JO', 'Jordan'), ('JP', 'Japan'), ('KE', 'Kenya'), ('KG', 'Kyrgyzstan'),
  ('KH', 'Cambodia'), ('KI', 'Kiribati'), ('KM', 'Comoros'), ('KN', 'St. Kitts & Nevis'),
  ('KP', 'North Korea'), ('KR', 'South Korea'), ('KW', 'Kuwait'), ('KY', 'Cayman Islands'),
  ('KZ', 'Kazakhstan'), ('LA', 'Laos'), ('LB', 'Lebanon'), ('LC', 'St. Lucia'),
  ('LI', 'Liechtenstein'), ('LK', 'Sri Lanka'), ('LR', 'Liberia'), ('LS', 'Lesotho'),
  ('LT', 'Lithuania'), ('LU', 'Luxembourg'), ('LV', 'Latvia'), ('LY', 'Libya'),
  ('MA', 'Morocco'), ('MC', 'Monaco'), ('MD', 'Moldova'), ('ME', 'Montenegro'),
  ('MF', 'St. Martin'), ('MG', 'Madagascar'), ('MH', 'Marshall Islands'), ('MK', 'North Macedonia'),
  ('ML', 'Mali'), ('MM', 'Myanmar (Burma)'), ('MN', 'Mongolia'), ('MO', 'Macao SAR China'),
  ('MP', 'Northern Mariana Islands'), ('MQ', 'Martinique'), ('MR', 'Mauritania'), ('MS', 'Montserrat'),
  ('MT', 'Malta'), ('MU', 'Mauritius'), ('MV', 'Maldives'), ('MW', 'Malawi'),
  ('MX', 'Mexico'), ('MY', 'Malaysia'), ('MZ', 'Mozambique'), ('NA', 'Namibia'),
  ('NC', 'New Caledonia'), ('NE', 'Niger'), ('NF', 'Norfolk Island'), ('NG', 'Nigeria'),
  ('NI', 'Nicaragua'), ('NL', 'Netherlands'), ('NO', 'Norway'), ('NP', 'Nepal'),
  ('NR', 'Nauru'), ('NU', 'Niue'), ('NZ', 'New Zealand'), ('OM', 'Oman'),
  ('PA', 'Panama'), ('PE', 'Peru'), ('PF', 'French Polynesia'), ('PG', 'Papua New Guinea'),
  ('PH', 'Philippines'), ('PK', 'Pakistan'), ('PL', 'Poland'), ('PM', 'St. Pierre & Miquelon'),
  ('PN', 'Pitcairn Islands'), ('PR', 'Puerto Rico'), ('PS', 'Palestinian Territories'), ('PT', 'Portugal'),
  ('PW', 'Palau'), ('PY', 'Paraguay'), ('QA', 'Qatar'), ('RE', 'Réunion'),
  ('RO', 'Romania'), ('RS', 'Serbia'), ('RU', 'Russia'), ('RW', 'Rwanda'),
  ('SA', 'Saudi Arabia'), ('SB', 'Solomon Islands'), ('SC', 'Seychelles'), ('SD', 'Sudan'),
  ('SE', 'Sweden'), ('SG', 'Singapore'), ('SH', 'St. Helena'), ('SI', 'Slovenia'),
  ('SJ', 'Svalbard & Jan Mayen'), ('SK', 'Slovakia'), ('SL', 'Sierra Leone'), ('SM', 'San Marino'),
  ('SN', 'Senegal'), ('SO', 'Somalia'), ('SR', 'Suriname'), ('SS', 'South Sudan'),
  ('ST', 'São Tomé & Príncipe'), ('SV', 'El Salvador'), ('SX', 'Sint Maarten'), ('SY', 'Syria'),
  ('SZ', 'Eswatini'), ('TC', 'Turks & Caicos Islands'), ('TD', 'Chad'), ('TF', 'French Southern Territories'),
  ('TG', 'Togo'), ('TH', 'Thailand'), ('TJ', 'Tajikistan'), ('TK', 'Tokelau'),
  ('TL', 'Timor-Leste'), ('TM', 'Turkmenistan'), ('TN', 'Tunisia'), ('TO', 'Tonga'),
  ('TR', 'Türkiye'), ('TT', 'Trinidad & Tobago'), ('TV', 'Tuvalu'), ('TW', 'Taiwan'),
  ('TZ', 'Tanzania'), ('UA', 'Ukraine'), ('UG', 'Uganda'), ('UM', 'U.S. Outlying Islands'),
  ('US', 'United States'), ('UY', 'Uruguay'), ('UZ', 'Uzbekistan'), ('VA', 'Vatican City'),
  ('VC', 'St. Vincent & Grenadines'), ('VE', 'Venezuela'), ('VG', 'British Virgin Islands'), ('VI', 'U.S. Virgin Islands'),
  ('VN', 'Vietnam'), ('VU', 'Vanuatu'), ('WF', 'Wallis & Futuna'), ('WS', 'Samoa'),
  ('YE', 'Yemen'), ('YT', 'Mayotte'), ('ZA', 'South Africa'), ('ZM', 'Zambia'),
  ('ZW', 'Zimbabwe');

create table streakwar_private.leaderboard_country_memberships (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  country_code text not null references streakwar_private.leaderboard_countries(code)
);

create index leaderboard_country_memberships_country_idx
  on streakwar_private.leaderboard_country_memberships (country_code, user_id);

alter table streakwar_private.leaderboard_countries enable row level security;
alter table streakwar_private.leaderboard_country_memberships enable row level security;
revoke all on streakwar_private.leaderboard_countries, streakwar_private.leaderboard_country_memberships
  from public, anon, authenticated;

create function streakwar_private.leaderboard_countries_for_picker()
returns table (code text, name text) language sql stable security definer set search_path = '' as $$
  select c.code, c.name from streakwar_private.leaderboard_countries c
  where (select auth.uid()) is not null order by c.name, c.code;
$$;

create function streakwar_private.set_leaderboard_country(p_country_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  viewer uuid := (select auth.uid());
begin
  if viewer is null then raise exception 'Sign in to change your leaderboard country.'; end if;
  if p_country_code is null then
    delete from streakwar_private.leaderboard_country_memberships where user_id = viewer;
    return;
  end if;
  if not exists (select 1 from streakwar_private.leaderboard_countries where code = p_country_code) then
    raise exception 'Choose a country from the list.';
  end if;
  insert into streakwar_private.leaderboard_country_memberships (user_id, country_code)
  values (viewer, p_country_code)
  on conflict (user_id) do update set country_code = excluded.country_code;
end;
$$;

create function streakwar_private.get_local_leaderboard()
returns jsonb language sql stable security definer set search_path = '' as $$
  with viewer_country as (
    select c.code, c.name from streakwar_private.leaderboard_country_memberships m
    join streakwar_private.leaderboard_countries c on c.code = m.country_code
    where m.user_id = (select auth.uid())
  ), ranked as (
    select p.id, p.username, p.full_name, coalesce(p.total_points, 0) as total_points,
      row_number() over (order by coalesce(p.total_points, 0) desc, p.id) as rank
    from streakwar_private.leaderboard_country_memberships m
    join viewer_country c on c.code = m.country_code
    join public.profiles p on p.id = m.user_id
  )
  select jsonb_build_object('country', to_jsonb(c),
    'rows', (select coalesce(jsonb_agg(to_jsonb(r) - 'rank' order by r.rank), '[]'::jsonb) from ranked r where r.rank <= 100),
    'myRank', (select r.rank from ranked r where r.id = (select auth.uid())))
  from viewer_country c;
$$;

create function public.get_leaderboard_countries()
returns table (code text, name text) language sql stable security invoker set search_path = '' as $$
  select * from streakwar_private.leaderboard_countries_for_picker();
$$;

create function public.set_leaderboard_country(p_country_code text)
returns void language sql security invoker set search_path = '' as $$
  select streakwar_private.set_leaderboard_country(p_country_code);
$$;

create function public.get_local_leaderboard()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select streakwar_private.get_local_leaderboard();
$$;

revoke execute on function streakwar_private.leaderboard_countries_for_picker(),
  streakwar_private.set_leaderboard_country(text), streakwar_private.get_local_leaderboard(),
  public.get_leaderboard_countries(), public.set_leaderboard_country(text), public.get_local_leaderboard()
  from public, anon;
grant execute on function streakwar_private.leaderboard_countries_for_picker(),
  streakwar_private.set_leaderboard_country(text), streakwar_private.get_local_leaderboard(),
  public.get_leaderboard_countries(), public.set_leaderboard_country(text), public.get_local_leaderboard()
  to authenticated;
