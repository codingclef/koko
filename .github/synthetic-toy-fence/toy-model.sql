-- Standalone teaching fixture. No product schema or migration.
CREATE ROLE qa_toy_fence_writer NOLOGIN NOSUPERUSER NOBYPASSRLS;
-- Permit only this freshly created toy writer to be selected explicitly; never inherit it.
GRANT qa_toy_fence_writer TO CURRENT_USER WITH SET TRUE, INHERIT FALSE;
CREATE SCHEMA toy_fence;
REVOKE ALL ON SCHEMA toy_fence FROM PUBLIC;
GRANT USAGE ON SCHEMA toy_fence TO qa_toy_fence_writer;

CREATE TABLE toy_fence.control (
  singleton boolean PRIMARY KEY CHECK (singleton),
  is_open boolean NOT NULL,
  epoch integer NOT NULL CHECK (epoch BETWEEN 1 AND 3),
  rev integer NOT NULL CHECK (rev > 0)
);
INSERT INTO toy_fence.control VALUES (true, true, 1, 1);

CREATE TABLE toy_fence.cedar (id integer PRIMARY KEY, toy_memo text NOT NULL);
INSERT INTO toy_fence.cedar VALUES (1, 'seed');
GRANT SELECT, INSERT ON toy_fence.cedar TO qa_toy_fence_writer;

-- The GUC describes ordinary fixture compatibility, not authentication.
-- The definer is necessary only to see and row-lock the private toy singleton.
CREATE FUNCTION toy_fence.check_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $toy$
DECLARE open_flag boolean; allowed_epoch integer;
BEGIN
  SELECT is_open, epoch INTO open_flag, allowed_epoch
    FROM toy_fence.control WHERE singleton FOR SHARE;
  IF NOT FOUND OR NOT open_flag THEN
    RAISE SQLSTATE 'P9001' USING MESSAGE = 'TOY_PAUSED';
  END IF;
  IF current_setting('toy_fence.epoch', true) IS DISTINCT FROM allowed_epoch::text THEN
    RAISE SQLSTATE 'P9002' USING MESSAGE = 'TOY_REFRESH';
  END IF;
  RETURN NULL;
END;
$toy$;
REVOKE EXECUTE ON FUNCTION toy_fence.check_write() FROM PUBLIC;
CREATE TRIGGER toy_epoch_gate BEFORE INSERT ON toy_fence.cedar
FOR EACH STATEMENT EXECUTE FUNCTION toy_fence.check_write();
ALTER TABLE toy_fence.cedar ENABLE ALWAYS TRIGGER toy_epoch_gate;
