-- Restrict authenticated-only RLS policies from PUBLIC to authenticated role
ALTER POLICY "calendar members can view members" ON public.calendar_members TO authenticated;
ALTER POLICY "calendar_members_delete" ON public.calendar_members TO authenticated;
ALTER POLICY "calendar_members_insert" ON public.calendar_members TO authenticated;
ALTER POLICY "calendar_members_update" ON public.calendar_members TO authenticated;

ALTER POLICY "calendar members can view calendars" ON public.calendars TO authenticated;
ALTER POLICY "calendar owner can delete calendars" ON public.calendars TO authenticated;
ALTER POLICY "calendar owner can update calendars" ON public.calendars TO authenticated;
ALTER POLICY "family members can create calendars" ON public.calendars TO authenticated;

ALTER POLICY "members can manage event reminders" ON public.event_reminders TO authenticated;

ALTER POLICY "family members can view votes" ON public.event_votes TO authenticated;
ALTER POLICY "users can manage their own votes" ON public.event_votes TO authenticated;

ALTER POLICY "members can delete events" ON public.events TO authenticated;
ALTER POLICY "members can insert events" ON public.events TO authenticated;
ALTER POLICY "members can update events" ON public.events TO authenticated;
ALTER POLICY "members can view events" ON public.events TO authenticated;

ALTER POLICY "family members can view their family" ON public.families TO authenticated;

ALTER POLICY "family members can view members of their family" ON public.family_members TO authenticated;
ALTER POLICY "users can update their own display name" ON public.family_members TO authenticated;

ALTER POLICY "family members can manage memos" ON public.memos TO authenticated;

ALTER POLICY "users can manage their own push subscriptions" ON public.push_subscriptions TO authenticated;

ALTER POLICY "reminder group members can view members" ON public.reminder_group_members TO authenticated;
ALTER POLICY "reminder_group_members_delete" ON public.reminder_group_members TO authenticated;
ALTER POLICY "reminder_group_members_insert" ON public.reminder_group_members TO authenticated;
ALTER POLICY "reminder_group_members_update" ON public.reminder_group_members TO authenticated;

ALTER POLICY "family members can create reminder groups" ON public.reminder_groups TO authenticated;
ALTER POLICY "reminder group members can view groups" ON public.reminder_groups TO authenticated;
ALTER POLICY "reminder group owners can delete groups" ON public.reminder_groups TO authenticated;
ALTER POLICY "reminder group owners can update groups" ON public.reminder_groups TO authenticated;

ALTER POLICY "members can manage reminder items" ON public.reminder_items TO authenticated;

ALTER POLICY "members can delete reminder lists" ON public.reminder_lists TO authenticated;
ALTER POLICY "members can update reminder lists" ON public.reminder_lists TO authenticated;
ALTER POLICY "members can view reminder lists" ON public.reminder_lists TO authenticated;
ALTER POLICY "shopping list inserts require authorized rpc" ON public.reminder_lists TO authenticated;

ALTER POLICY "Users can manage their own calendar preferences" ON public.user_calendar_preferences TO authenticated;
ALTER POLICY "Users can manage their own preferences" ON public.user_preferences TO authenticated;
