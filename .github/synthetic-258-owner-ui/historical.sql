
        create table public.calendars (
          id uuid primary key default gen_random_uuid(),
          family_id uuid not null references public.families(id) on delete cascade,
          created_by uuid references auth.users(id),
          name text not null, color text not null, sort_order integer not null default 0,
          created_at timestamptz not null default now(), updated_at timestamptz not null default now()
        );
        alter table public.calendars enable row level security;
        alter table public.events add column calendar_id uuid
          references public.calendars(id) on delete set null;
      