-- Older clients used this column for free text. Preserve historical rows while
-- limiting new writes and the replies visible to readers.
create function public.is_workout_cheer(value text)
returns boolean language sql immutable strict parallel safe
as $$
  select value in ('Nice work!', 'Keep it up!', 'Strong finish!', 'You''ve got this!');
$$;

alter table public.workout_comments add constraint workout_comments_preset_content
  check (public.is_workout_cheer(content)) not valid;

create policy preset_workout_cheers_visible on public.workout_comments
  as restrictive for select using (public.is_workout_cheer(content));

-- Challenge banter already uses these fixed keys throughout the app.
alter table public.challenge_messages add constraint challenge_messages_preset_key
  check (message_key in ('see_you_at_top', 'just_giving_up', 'warming_up',
    'may_best_win', 'falling_behind', 'gg_better_athlete')) not valid;
