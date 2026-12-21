-- Harden mutable search_path on public functions and revoke anon/PUBLIC execute
-- on SECURITY DEFINER helper functions while preserving authenticated/service_role access.

ALTER FUNCTION public.consume_app_invite(text, text) SET search_path = public, pg_temp;
ALTER FUNCTION public.get_my_calendar_ids() SET search_path = public, pg_temp;
ALTER FUNCTION public.get_my_family(uuid) SET search_path = public, pg_temp;
ALTER FUNCTION public.get_my_family_ids() SET search_path = public, pg_temp;
ALTER FUNCTION public.get_my_list_ids() SET search_path = public, pg_temp;
ALTER FUNCTION public.get_my_owned_calendar_ids() SET search_path = public, pg_temp;
ALTER FUNCTION public.get_my_owned_reminder_group_ids() SET search_path = public, pg_temp;
ALTER FUNCTION public.get_my_reminder_group_ids() SET search_path = public, pg_temp;
ALTER FUNCTION public.get_or_create_family(uuid) SET search_path = public, pg_temp;
ALTER FUNCTION public.prevent_reminder_list_scope_change() SET search_path = public, pg_temp;
ALTER FUNCTION public.update_updated_at() SET search_path = public, pg_temp;

REVOKE EXECUTE ON FUNCTION public.get_my_calendar_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_calendar_ids() TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.get_my_family_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_family_ids() TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.get_my_list_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_list_ids() TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.get_my_owned_calendar_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_owned_calendar_ids() TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.get_my_owned_reminder_group_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_owned_reminder_group_ids() TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.get_my_reminder_group_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_reminder_group_ids() TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.is_family_member_of_reminder_group(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_family_member_of_reminder_group(uuid, uuid) TO authenticated, service_role;
