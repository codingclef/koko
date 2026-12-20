-- Install the dormant KoKo family-invite contract in one migration transaction.
-- An empty enrollment and disabled issuance are the default.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

DO $pilot_preflight$
BEGIN
 IF current_user <> 'postgres'
 OR current_setting('server_version_num')::int NOT BETWEEN 170000 AND 179999
 OR current_setting('lock_timeout') <> '3s'
 OR current_setting('statement_timeout') <> '30s' THEN
  RAISE EXCEPTION 'family invite pilot requires the PostgreSQL 17 migration owner and transaction bounds';
 END IF;
 IF to_regnamespace('koko_family_invite_pilot') IS NOT NULL OR EXISTS (
  SELECT 1 FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname IN (
    'family_invite_v2_contract','family_invite_v2_capability','issue_family_invite_v2',
    'list_family_invites_v2','revoke_family_invite_v2','accept_family_invite_v2')
 ) THEN
  RAISE EXCEPTION 'family invite pilot schema or RPC already exists';
 END IF;
 IF to_regprocedure('public.get_app_access(uuid)') IS NULL
 OR to_regprocedure('public.join_family_by_invite_code(uuid,text,text)') IS NULL
 OR NOT EXISTS (
  SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attname='user_id'
  WHERE i.indrelid='public.family_members'::regclass AND i.indisunique AND i.indisvalid
    AND i.indpred IS NULL AND i.indnkeyatts=1 AND i.indkey[0]=a.attnum
 ) OR (
  SELECT count(*) FROM pg_attribute WHERE attrelid='auth.identities'::regclass AND NOT attisdropped
   AND (attname,atttypid) IN (('id','uuid'::regtype),('user_id','uuid'::regtype),
                             ('provider','text'::regtype),('identity_data','jsonb'::regtype))
 ) <> 4 THEN
  RAISE EXCEPTION 'unexpected family invite pilot database baseline';
 END IF;
END $pilot_preflight$;

CREATE SCHEMA koko_family_invite_pilot;
REVOKE ALL ON SCHEMA koko_family_invite_pilot FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE koko_family_invite_pilot.policy (
 singleton boolean PRIMARY KEY CHECK(singleton),
 issuance_enabled boolean NOT NULL DEFAULT false,
 invalidate_when_issuer_role_lost boolean,
 max_live_per_issuer integer CHECK(max_live_per_issuer BETWEEN 1 AND 100),
 last_family_id uuid,
 last_enrollment_id uuid,
 CHECK((last_family_id IS NULL) = (last_enrollment_id IS NULL)),
 CHECK(NOT issuance_enabled OR (max_live_per_issuer IS NOT NULL AND invalidate_when_issuer_role_lost IS NOT NULL))
);
INSERT INTO koko_family_invite_pilot.policy(singleton) VALUES(true);
CREATE TABLE koko_family_invite_pilot.issuer_roles (
 app_role text NOT NULL CHECK(app_role IN ('admin','member')),
 -- Pilot-only role matrix: project app role may vary, but the issuer must be the family admin.
 family_role text NOT NULL CHECK(family_role='admin'),
 PRIMARY KEY(app_role,family_role)
);
-- Deliberately no default eligible role or active-limit policy.
-- Empty by default. Only an explicitly admitted family may ever have K2 enabled in this candidate.
-- Scope identity changes on a new enrollment so old outstanding links cannot revive after removal.
CREATE TABLE koko_family_invite_pilot.pilot_family (
 singleton boolean PRIMARY KEY CHECK(singleton),
 family_id uuid NOT NULL UNIQUE REFERENCES public.families(id) ON DELETE CASCADE,
 enrollment_id uuid NOT NULL UNIQUE DEFAULT pg_catalog.gen_random_uuid(),
 issuer_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 issuer_google_id uuid NOT NULL REFERENCES auth.identities(id) ON DELETE CASCADE,
 recipient_one_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 recipient_one_google_id uuid NOT NULL REFERENCES auth.identities(id) ON DELETE CASCADE,
 recipient_two_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 recipient_two_google_id uuid NOT NULL REFERENCES auth.identities(id) ON DELETE CASCADE,
 CHECK(issuer_user_id<>recipient_one_user_id AND issuer_user_id<>recipient_two_user_id AND recipient_one_user_id<>recipient_two_user_id),
 CHECK(issuer_google_id<>recipient_one_google_id AND issuer_google_id<>recipient_two_google_id AND recipient_one_google_id<>recipient_two_google_id)
);
-- An enrollment is replaced by delete/insert; in-place family/enrollment reassignment is not allowed.
CREATE FUNCTION koko_family_invite_pilot.reject_pilot_reassignment() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $pilot$
BEGIN
 RAISE EXCEPTION 'replace_pilot_enrollment_by_delete_and_insert';
 RETURN NULL;
END $pilot$;
REVOKE ALL ON FUNCTION koko_family_invite_pilot.reject_pilot_reassignment() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER pilot_enrollment_is_immutable BEFORE UPDATE ON koko_family_invite_pilot.pilot_family
 FOR EACH ROW EXECUTE FUNCTION koko_family_invite_pilot.reject_pilot_reassignment();
CREATE TABLE koko_family_invite_pilot.invites (
 id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
 family_id uuid NOT NULL REFERENCES public.families(id) ON DELETE CASCADE,
 issuer uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 pilot_enrollment_id uuid NOT NULL,
 code_hash bytea NOT NULL UNIQUE CHECK(pg_catalog.octet_length(code_hash)=32),
 created_at timestamptz NOT NULL, expires_at timestamptz NOT NULL CHECK(expires_at>created_at),
 used_at timestamptz, used_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
 revoked_at timestamptz,
 CHECK(used_by IS NULL OR used_at IS NOT NULL), CHECK(used_at IS NULL OR revoked_at IS NULL)
);
CREATE INDEX invites_owner_family_created ON koko_family_invite_pilot.invites(issuer,family_id,pilot_enrollment_id,created_at DESC,id);
ALTER TABLE koko_family_invite_pilot.policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE koko_family_invite_pilot.issuer_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE koko_family_invite_pilot.invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE koko_family_invite_pilot.pilot_family ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA koko_family_invite_pilot FROM PUBLIC, anon, authenticated, service_role;

-- Any missing, unconfirmed or differently bound Google identity makes the entire approved cohort unavailable.
CREATE FUNCTION koko_family_invite_pilot.pilot_actors_verified(pilot koko_family_invite_pilot.pilot_family) RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $actors$
 SELECT count(*)=3 AND EXISTS (
   SELECT 1 FROM public.family_members holder
   WHERE holder.family_id=(pilot).family_id AND holder.user_id=(pilot).issuer_user_id AND holder.role='admin'
 ) AND NOT EXISTS (
   SELECT 1 FROM public.family_members existing
   WHERE existing.family_id=(pilot).family_id AND existing.user_id<>(pilot).issuer_user_id
     AND (existing.role<>'member' OR existing.user_id NOT IN ((pilot).recipient_one_user_id,(pilot).recipient_two_user_id))
 )
 FROM (VALUES
   ((pilot).issuer_user_id,(pilot).issuer_google_id,false),
   ((pilot).recipient_one_user_id,(pilot).recipient_one_google_id,true),
   ((pilot).recipient_two_user_id,(pilot).recipient_two_google_id,true)
 ) expected(user_id,identity_id,recipient)
 JOIN auth.users u ON u.id=expected.user_id
 JOIN auth.identities g ON g.id=expected.identity_id AND g.user_id=u.id
 JOIN public.allowed_emails e ON e.email=lower(u.email)
 WHERE (NOT expected.recipient OR e.app_role='member')
 AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp())
 AND u.email_confirmed_at IS NOT NULL AND u.email IS NOT NULL AND btrim(u.email)<>''
 AND g.provider='google' AND lower(g.identity_data->>'email')=lower(u.email)
 AND g.identity_data->'email_verified'='true'::jsonb
$actors$;
REVOKE ALL ON FUNCTION koko_family_invite_pilot.pilot_actors_verified(koko_family_invite_pilot.pilot_family)
 FROM PUBLIC, anon, authenticated, service_role;

-- Check that already approved, familyless recipients are attached only to the dedicated one-owner scope.
-- No global access row is provisioned, restored, deleted, or reassigned by this review draft.
CREATE FUNCTION koko_family_invite_pilot.check_pilot_initial_state() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $pilot$
BEGIN
 -- Serialize clean-start checks with new family data and memberships.
 PERFORM 1 FROM public.families WHERE id=NEW.family_id FOR UPDATE;
 IF NOT FOUND OR EXISTS (SELECT 1 FROM public.calendars WHERE family_id=NEW.family_id)
 OR EXISTS (SELECT 1 FROM public.events WHERE family_id=NEW.family_id)
 OR EXISTS (SELECT 1 FROM public.recurrence_series WHERE family_id=NEW.family_id)
 OR EXISTS (SELECT 1 FROM public.shopping_lists WHERE family_id=NEW.family_id)
 OR EXISTS (SELECT 1 FROM public.reminder_groups WHERE family_id=NEW.family_id)
 OR EXISTS (SELECT 1 FROM public.memos WHERE family_id=NEW.family_id) THEN
  RAISE EXCEPTION 'pilot_requires_empty_dedicated_family';
 END IF;
 -- Main represents the founder/manager as a family-admin membership, not a global app admin.
 -- Only the selected founder row may be the first/current admin of this private test enrollment.
 PERFORM 1 FROM public.family_members m
 WHERE m.family_id=NEW.family_id AND m.user_id=NEW.issuer_user_id AND m.role='admin'
 FOR SHARE OF m;
 IF NOT FOUND THEN RAISE EXCEPTION 'pilot_requires_sole_family_admin'; END IF;
 -- Serialize the initial recipient check with foreign-key creation of a first membership.
 PERFORM 1 FROM auth.users u JOIN auth.identities g ON g.user_id=u.id
 JOIN public.allowed_emails e ON e.email=lower(u.email)
 WHERE (u.id=NEW.recipient_one_user_id AND g.id=NEW.recipient_one_google_id)
    OR (u.id=NEW.recipient_two_user_id AND g.id=NEW.recipient_two_google_id)
 ORDER BY u.id FOR UPDATE OF u FOR SHARE OF g,e;
 IF NOT koko_family_invite_pilot.pilot_actors_verified(NEW)
 OR EXISTS (SELECT 1 FROM public.family_members m WHERE m.user_id IN (NEW.recipient_one_user_id,NEW.recipient_two_user_id))
 THEN RAISE EXCEPTION 'pilot_requires_preapproved_familyless_recipients_and_sole_admin';
 END IF;
 RETURN NEW;
END $pilot$;
REVOKE ALL ON FUNCTION koko_family_invite_pilot.check_pilot_initial_state() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER pilot_requires_clean_start BEFORE INSERT ON koko_family_invite_pilot.pilot_family
 FOR EACH ROW EXECUTE FUNCTION koko_family_invite_pilot.check_pilot_initial_state();

-- Service routes authenticate the actor token first. The RPCs derive family and current permissions from DB.
CREATE FUNCTION koko_family_invite_pilot.issuer_family(a uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE f uuid;
BEGIN
 PERFORM 1 FROM public.families f
 JOIN koko_family_invite_pilot.pilot_family p ON p.family_id=f.id
 WHERE p.singleton AND p.issuer_user_id=a FOR KEY SHARE OF f;
 IF NOT FOUND THEN RETURN NULL; END IF;
 -- An Auth deletion locks the referenced user and identity before cascading to the enrollment.
 PERFORM 1 FROM auth.users WHERE id=a FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM auth.identities g JOIN koko_family_invite_pilot.pilot_family p
 ON p.issuer_google_id=g.id AND p.issuer_user_id=g.user_id
 WHERE p.singleton AND g.user_id=a FOR SHARE OF g;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT m.family_id INTO f FROM public.family_members m
 JOIN auth.users u ON u.id=m.user_id
 JOIN public.allowed_emails e ON e.email=lower(u.email)
 JOIN koko_family_invite_pilot.issuer_roles r ON r.app_role=e.app_role AND r.family_role=m.role
 JOIN koko_family_invite_pilot.pilot_family pilot ON pilot.singleton AND pilot.family_id=m.family_id AND pilot.issuer_user_id=u.id
 JOIN auth.identities issued_by_google ON issued_by_google.id=pilot.issuer_google_id AND issued_by_google.user_id=u.id
 WHERE u.id=a AND m.role='admin' AND koko_family_invite_pilot.pilot_actors_verified(pilot) AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp())
 FOR SHARE OF m,u,e,r,pilot,issued_by_google;
 RETURN f;
END $$;
REVOKE ALL ON FUNCTION koko_family_invite_pilot.issuer_family(uuid) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.family_invite_v2_contract() RETURNS text
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,pg_temp
AS $$ SELECT 'koko-family-invites-v2-one-admin-existing-app-access-20261219'::text $$;

-- Optional, snapshot-only display hint. It grants no permission and does not lock membership rows.
CREATE FUNCTION public.family_invite_v2_capability(p_actor uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('contract',public.family_invite_v2_contract(),'family_id',m.family_id,
   'mode', CASE WHEN p.issuance_enabled AND p.max_live_per_issuer IS NOT NULL
                    AND p.invalidate_when_issuer_role_lost IS NOT NULL THEN 'issue' ELSE 'manage' END)
 FROM public.family_members m
 JOIN auth.users u ON u.id=m.user_id
 JOIN public.allowed_emails e ON e.email=lower(u.email)
 JOIN koko_family_invite_pilot.issuer_roles r ON r.app_role=e.app_role AND r.family_role=m.role
 JOIN koko_family_invite_pilot.policy p ON p.singleton
 JOIN koko_family_invite_pilot.pilot_family pilot ON pilot.singleton AND pilot.family_id=m.family_id AND pilot.issuer_user_id=u.id
 WHERE u.id=p_actor AND m.role='admin' AND koko_family_invite_pilot.pilot_actors_verified(pilot) AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=statement_timestamp())
$$;

CREATE FUNCTION public.issue_family_invite_v2(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE f uuid; pilot_id uuid; k integer; n timestamptz; token text; rec koko_family_invite_pilot.invites%ROWTYPE;
BEGIN
 SELECT max_live_per_issuer INTO k FROM koko_family_invite_pilot.policy WHERE singleton AND issuance_enabled FOR SHARE;
 IF k IS NULL THEN RAISE EXCEPTION 'forbidden'; END IF;
 SELECT family_id,enrollment_id INTO f,pilot_id
 FROM koko_family_invite_pilot.pilot_family WHERE singleton AND issuer_user_id=p_actor;
 -- Check the cohort only after locking the family against concurrent membership writes.
 PERFORM 1 FROM public.families WHERE id=f FOR UPDATE;
 IF NOT FOUND OR koko_family_invite_pilot.issuer_family(p_actor) IS DISTINCT FROM f
 THEN RAISE EXCEPTION 'forbidden'; END IF;
 n:=clock_timestamp();
 IF (SELECT count(*) FROM koko_family_invite_pilot.invites WHERE issuer=p_actor AND family_id=f AND pilot_enrollment_id=pilot_id
     AND used_at IS NULL AND revoked_at IS NULL AND expires_at>n)>=k THEN RAISE EXCEPTION 'invite_limit'; END IF;
 -- First 12 hexadecimal digits of each independent v4 UUID omit version and variant bits.
 token:='K2'||upper(left(replace(gen_random_uuid()::text,'-',''),12)||left(replace(gen_random_uuid()::text,'-',''),12));
 INSERT INTO koko_family_invite_pilot.invites(family_id,issuer,pilot_enrollment_id,code_hash,created_at,expires_at)
 VALUES(f,p_actor,pilot_id,sha256(convert_to(token,'UTF8')),n,n+interval '168 hours') RETURNING * INTO rec;
 RETURN jsonb_build_object('id',rec.id,'expires_at',rec.expires_at,'code',token);
END $$;

CREATE FUNCTION public.list_family_invites_v2(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE f uuid; result jsonb;
BEGIN
 f:=koko_family_invite_pilot.issuer_family(p_actor);
 IF f IS NULL THEN RAISE EXCEPTION 'forbidden'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'created_at',created_at,'expires_at',expires_at,
   'used_at',used_at,'revoked_at',revoked_at) ORDER BY created_at DESC,id),'[]'::jsonb)
 INTO result FROM koko_family_invite_pilot.invites WHERE issuer=p_actor AND family_id=f
 AND pilot_enrollment_id=(SELECT enrollment_id FROM koko_family_invite_pilot.pilot_family WHERE singleton AND family_id=f);
 RETURN result;
END $$;
CREATE FUNCTION public.revoke_family_invite_v2(p_actor uuid,p_invite_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE f uuid;
BEGIN
 PERFORM 1 FROM koko_family_invite_pilot.policy WHERE singleton FOR SHARE;
 f:=koko_family_invite_pilot.issuer_family(p_actor);
 IF f IS NULL THEN RAISE EXCEPTION 'forbidden'; END IF;
 UPDATE koko_family_invite_pilot.invites SET revoked_at=clock_timestamp() WHERE id=p_invite_id AND
  issuer=p_actor AND family_id=f AND pilot_enrollment_id=
   (SELECT enrollment_id FROM koko_family_invite_pilot.pilot_family WHERE singleton AND family_id=f)
  AND used_at IS NULL AND revoked_at IS NULL AND expires_at>clock_timestamp();
 RETURN FOUND;
END $$;

CREATE FUNCTION public.accept_family_invite_v2(p_actor uuid,p_code text,p_display_name text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE i koko_family_invite_pilot.invites%ROWTYPE; approved_actor uuid; old_family uuid; added uuid; n timestamptz; strict_role boolean; expected_google_id uuid;
BEGIN
 IF p_code IS NULL OR p_code !~ '^K2[0-9A-F]{24}$' THEN RAISE EXCEPTION 'invalid_invite'; END IF;
 -- Use the same policy-before-enrollment lock order as issuing and closing.
 SELECT invalidate_when_issuer_role_lost INTO strict_role
 FROM koko_family_invite_pilot.policy WHERE singleton FOR SHARE;
 IF strict_role IS NULL THEN RAISE EXCEPTION 'invalid_invite'; END IF;
 SELECT * INTO i FROM koko_family_invite_pilot.invites WHERE code_hash=sha256(convert_to(p_code,'UTF8'));
 PERFORM 1 FROM public.families WHERE id=i.family_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid_invite'; END IF;
 -- The persisted target and immutable cohort determine the accepted account. Ownership of the link alone grants nothing.
 SELECT CASE
   WHEN pilot.recipient_one_user_id=p_actor THEN pilot.recipient_one_google_id
   WHEN pilot.recipient_two_user_id=p_actor THEN pilot.recipient_two_google_id
 END INTO expected_google_id FROM koko_family_invite_pilot.pilot_family pilot
 WHERE pilot.singleton AND pilot.family_id=i.family_id AND pilot.enrollment_id=i.pilot_enrollment_id
 AND koko_family_invite_pilot.pilot_actors_verified(pilot);
 IF expected_google_id IS NULL THEN RAISE EXCEPTION 'invalid_invite'; END IF;
 -- Validate and lock the exact approved Google identity as well as the app user on the accepted path.
 SELECT u.id INTO approved_actor FROM auth.users u JOIN auth.identities g ON g.user_id=u.id
 JOIN public.allowed_emails e ON e.email=lower(u.email) AND e.app_role='member'
 WHERE u.id=p_actor AND g.id=expected_google_id AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp())
 AND u.email_confirmed_at IS NOT NULL AND u.email IS NOT NULL AND btrim(u.email)<>''
 AND g.provider='google' AND lower(g.identity_data->>'email')=lower(u.email)
 AND g.identity_data->'email_verified'='true'::jsonb FOR SHARE OF u,g,e;
 IF approved_actor IS NULL THEN RAISE EXCEPTION 'invalid_invite'; END IF;
 PERFORM 1 FROM auth.users WHERE id=i.issuer FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid_invite'; END IF;
 IF strict_role AND koko_family_invite_pilot.issuer_family(i.issuer) IS DISTINCT FROM i.family_id
 THEN RAISE EXCEPTION 'invalid_invite'; END IF;
 PERFORM 1 FROM koko_family_invite_pilot.pilot_family pilot WHERE pilot.singleton
 AND pilot.family_id=i.family_id AND pilot.enrollment_id=i.pilot_enrollment_id
 AND ((pilot.recipient_one_user_id=p_actor AND pilot.recipient_one_google_id=expected_google_id)
   OR (pilot.recipient_two_user_id=p_actor AND pilot.recipient_two_google_id=expected_google_id))
 AND koko_family_invite_pilot.pilot_actors_verified(pilot) FOR SHARE OF pilot;
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid_invite'; END IF;
 SELECT * INTO i FROM koko_family_invite_pilot.invites WHERE id=i.id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid_invite'; END IF;
 SELECT family_id INTO old_family FROM public.family_members WHERE user_id=p_actor FOR SHARE;
 IF i.used_at IS NOT NULL THEN
  -- Permit only the same completed operation to be safely retried.
  IF i.used_by=p_actor AND old_family=i.family_id THEN RETURN old_family; END IF;
  RAISE EXCEPTION 'invalid_invite';
 END IF;
 IF i.revoked_at IS NOT NULL OR i.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'invalid_invite'; END IF;
 -- Fresh links respect a separately configured role-loss policy, not the issuance or UI switches.
 -- Leaving the family, losing its admin role, or losing app access always invalidates outstanding links.
 PERFORM 1 FROM public.family_members m
 JOIN auth.users u ON u.id=m.user_id
 JOIN public.allowed_emails e ON e.email=lower(u.email)
 WHERE u.id=i.issuer AND m.family_id=i.family_id AND m.role='admin' AND u.deleted_at IS NULL
 AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp()) FOR SHARE OF m,u,e;
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid_invite'; END IF;
 -- A fresh link may only join a recipient with no current family, including this pilot family.
 IF old_family IS NOT NULL THEN RAISE EXCEPTION 'already_in_family'; END IF;
 INSERT INTO public.family_members(family_id,user_id,display_name,role)
 VALUES(i.family_id,p_actor,coalesce(nullif(left(btrim(p_display_name),80),''),'Member'),'member')
 ON CONFLICT(user_id) DO NOTHING RETURNING family_id INTO added;
 IF added IS NULL THEN
  SELECT family_id INTO old_family FROM public.family_members WHERE user_id=p_actor FOR SHARE;
  IF old_family IS NOT NULL THEN RAISE EXCEPTION 'already_in_family'; END IF;
  RAISE EXCEPTION USING ERRCODE='40001', MESSAGE='membership_result_unproven';
 END IF;
 -- Membership and this pilot's invite receipt are the only writes on successful acceptance.
 -- Existing global app access was held for share above; this pilot never provisions or mutates it.
 n:=clock_timestamp();
 IF i.expires_at<=n THEN RAISE EXCEPTION 'invalid_invite'; END IF;
 UPDATE koko_family_invite_pilot.invites SET used_at=n,used_by=p_actor WHERE id=i.id;
 RETURN added;
END $$;

REVOKE ALL ON FUNCTION public.family_invite_v2_contract(), public.family_invite_v2_capability(uuid), public.issue_family_invite_v2(uuid),
 public.list_family_invites_v2(uuid),public.revoke_family_invite_v2(uuid,uuid),
 public.accept_family_invite_v2(uuid,text,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.family_invite_v2_contract(), public.family_invite_v2_capability(uuid), public.issue_family_invite_v2(uuid),
 public.list_family_invites_v2(uuid),public.revoke_family_invite_v2(uuid,uuid),
 public.accept_family_invite_v2(uuid,text,text) TO service_role;

DO $pilot_readback$
BEGIN
 IF EXISTS (SELECT 1 FROM koko_family_invite_pilot.pilot_family)
 OR EXISTS (SELECT 1 FROM koko_family_invite_pilot.issuer_roles)
 OR (SELECT issuance_enabled FROM koko_family_invite_pilot.policy WHERE singleton) IS DISTINCT FROM false THEN
  RAISE EXCEPTION 'family invite installation is not dormant';
 END IF;
 IF NOT has_function_privilege('service_role','public.accept_family_invite_v2(uuid,text,text)','EXECUTE')
 OR has_function_privilege('anon','public.accept_family_invite_v2(uuid,text,text)','EXECUTE')
 OR has_function_privilege('authenticated','public.accept_family_invite_v2(uuid,text,text)','EXECUTE') THEN
  RAISE EXCEPTION 'unexpected family invite RPC permissions';
 END IF;
END $pilot_readback$;
