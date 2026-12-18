CREATE SCHEMA qa_invite_contract;
SET search_path=qa_invite_contract,pg_catalog;

CREATE TABLE actors(id uuid PRIMARY KEY);
CREATE TABLE families(id uuid PRIMARY KEY);
CREATE TABLE family_members(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES families(id),
  user_id uuid NOT NULL UNIQUE REFERENCES actors(id),
  display_name text NOT NULL,
  role text NOT NULL CHECK(role IN ('admin','member')),
  UNIQUE(family_id,user_id)
);
CREATE TABLE issued(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES families(id),
  issuer uuid NOT NULL REFERENCES actors(id),
  token_hash bytea NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  used_by uuid REFERENCES actors(id),
  revoked_at timestamptz,
  CHECK ((used_at IS NULL) = (used_by IS NULL)),
  CHECK (used_at IS NULL OR revoked_at IS NULL)
);
CREATE TABLE switches(id boolean PRIMARY KEY CHECK(id), issuing boolean NOT NULL);
INSERT INTO switches VALUES(true,true);

CREATE FUNCTION family_invite_v2_contract() RETURNS text LANGUAGE sql IMMUTABLE
AS $$ SELECT 'koko-family-invites-v2-20261217'::text $$;
CREATE FUNCTION admin_family(p_actor uuid) RETURNS uuid LANGUAGE plpgsql STABLE
SET search_path=qa_invite_contract,pg_catalog AS $$
DECLARE f uuid;
BEGIN
  SELECT family_id INTO f FROM family_members WHERE user_id=p_actor AND role='admin';
  IF f IS NULL THEN RAISE EXCEPTION 'forbidden'; END IF;
  RETURN f;
END $$;
CREATE FUNCTION issue_family_invite_v2(p_actor uuid) RETURNS json LANGUAGE plpgsql
SET search_path=qa_invite_contract,pg_catalog AS $$
DECLARE f uuid; tok text; j json;
BEGIN
  IF NOT (SELECT issuing FROM switches WHERE id) THEN RAISE EXCEPTION 'forbidden'; END IF;
  f:=admin_family(p_actor);
  PERFORM 1 FROM families WHERE id=f FOR UPDATE;
  IF (SELECT count(*) FROM issued WHERE family_id=f AND used_at IS NULL
      AND revoked_at IS NULL AND expires_at>clock_timestamp()) >= 2 THEN RAISE EXCEPTION 'invite_limit'; END IF;
  tok:='K2'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,24));
  INSERT INTO issued(family_id,issuer,token_hash,expires_at) VALUES
    (f,p_actor,sha256(convert_to(tok,'UTF8')),clock_timestamp()+interval '1 hour')
    RETURNING json_build_object('id',id,'code',tok,'expires_at',expires_at) INTO j;
  RETURN j;
END $$;
CREATE FUNCTION list_family_invites_v2(p_actor uuid) RETURNS json LANGUAGE plpgsql
SET search_path=qa_invite_contract,pg_catalog AS $$
DECLARE f uuid; j json;
BEGIN
  f:=admin_family(p_actor);
  SELECT coalesce(json_agg(json_build_object('id',id,'created_at',created_at,
        'expires_at',expires_at,'used_at',used_at,'revoked_at',revoked_at) ORDER BY created_at,id),'[]'::json)
    INTO j FROM issued WHERE family_id=f;
  RETURN j;
END $$;
CREATE FUNCTION revoke_family_invite_v2(p_actor uuid,p_invite_id uuid) RETURNS boolean LANGUAGE plpgsql
SET search_path=qa_invite_contract,pg_catalog AS $$
DECLARE f uuid; candidate uuid;
BEGIN
  f:=admin_family(p_actor);
  UPDATE issued SET revoked_at=clock_timestamp()
    WHERE id=p_invite_id AND family_id=f AND used_at IS NULL AND revoked_at IS NULL
    RETURNING id INTO candidate;
  RETURN candidate IS NOT NULL;
END $$;
CREATE FUNCTION accept_family_invite_v2(p_actor uuid,p_code text,p_display_name text) RETURNS uuid LANGUAGE plpgsql
SET search_path=qa_invite_contract,pg_catalog AS $$
DECLARE invitation issued%rowtype; current_f uuid; added uuid;
BEGIN
  IF p_code IS NULL OR p_code !~ '^K2[0-9A-F]{24}$' THEN RAISE EXCEPTION 'invalid_invite'; END IF;
  -- Serialize one actor's legitimate parallel acceptance attempts before locking the invitation.
  PERFORM 1 FROM actors WHERE id=p_actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'forbidden'; END IF;
  SELECT * INTO invitation FROM issued WHERE token_hash=sha256(convert_to(p_code,'UTF8')) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid_invite'; END IF;
  SELECT family_id INTO current_f FROM family_members WHERE user_id=p_actor;
  -- Lost-response retry is a read of a matching completed outcome, never a second grant.
  IF invitation.used_at IS NOT NULL THEN
    IF invitation.used_by=p_actor AND current_f=invitation.family_id THEN RETURN current_f; END IF;
    RAISE EXCEPTION 'invalid_invite';
  END IF;
  IF invitation.revoked_at IS NOT NULL OR invitation.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'invalid_invite'; END IF;
  IF current_f IS NOT NULL THEN
    IF current_f=invitation.family_id THEN RETURN current_f; END IF;
    RAISE EXCEPTION 'already_in_family';
  END IF;
  INSERT INTO family_members(family_id,user_id,display_name,role) VALUES
    (invitation.family_id,p_actor,coalesce(nullif(left(btrim(p_display_name),80),''),'Member'),'member')
    ON CONFLICT(user_id) DO NOTHING RETURNING family_id INTO added;
  IF added IS NULL THEN
    -- A writer outside this toy function may have won the unique membership.
    -- At READ COMMITTED, a new SQL statement sees the winner after lock resolution.
    SELECT family_id INTO current_f FROM family_members WHERE user_id=p_actor;
    IF current_f=invitation.family_id THEN RETURN current_f; END IF;
    IF current_f IS NOT NULL THEN RAISE EXCEPTION 'already_in_family'; END IF;
    RAISE EXCEPTION USING MESSAGE='membership_result_unproven', ERRCODE='40001';
  END IF;
  UPDATE issued SET used_at=clock_timestamp(), used_by=p_actor WHERE id=invitation.id;
  RETURN added;
END $$;
