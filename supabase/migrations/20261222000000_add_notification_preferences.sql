alter table public.user_preferences
  add column if not exists notify_event_changes boolean not null default true,
  add column if not exists notify_daily_digest boolean not null default true;
