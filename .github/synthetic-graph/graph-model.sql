-- Standalone synthetic graph only; no application tables or real data.
BEGIN;
CREATE SCHEMA qa_lease_graph;
SET LOCAL search_path = pg_catalog,qa_lease_graph;
CREATE TABLE qa_lease_graph.crews(id integer PRIMARY KEY, label text NOT NULL);
CREATE TABLE qa_lease_graph.bins(id integer PRIMARY KEY, crew_id integer NOT NULL REFERENCES qa_lease_graph.crews ON DELETE CASCADE, label text NOT NULL);
CREATE TABLE qa_lease_graph.bin_members(bin_id integer REFERENCES qa_lease_graph.bins ON DELETE CASCADE, viewer_id integer, PRIMARY KEY(bin_id,viewer_id));
CREATE TABLE qa_lease_graph.bin_views(viewer_id integer, bin_id integer REFERENCES qa_lease_graph.bins ON DELETE CASCADE, visible boolean NOT NULL,
  PRIMARY KEY(viewer_id,bin_id));
CREATE TABLE qa_lease_graph.patterns(id integer PRIMARY KEY, crew_id integer NOT NULL REFERENCES qa_lease_graph.crews ON DELETE CASCADE,
  bin_id integer CONSTRAINT model_pattern_keep REFERENCES qa_lease_graph.bins ON DELETE NO ACTION NOT DEFERRABLE,
  ended boolean NOT NULL, caption text NOT NULL);
CREATE TABLE qa_lease_graph.entries(id integer PRIMARY KEY, crew_id integer NOT NULL REFERENCES qa_lease_graph.crews ON DELETE CASCADE,
  bin_id integer CONSTRAINT model_entry_keep REFERENCES qa_lease_graph.bins ON DELETE NO ACTION NOT DEFERRABLE,
  revision integer NOT NULL DEFAULT 0, cancelled boolean NOT NULL DEFAULT false, caption text NOT NULL);
CREATE TABLE qa_lease_graph.move_marks(entry_id integer, revision integer, new_bin integer, PRIMARY KEY(entry_id,revision));
CREATE FUNCTION qa_lease_graph.write_move() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,qa_lease_graph AS $fn$
BEGIN
 IF NEW.bin_id IS DISTINCT FROM OLD.bin_id THEN
  NEW.revision=OLD.revision+1;
  INSERT INTO qa_lease_graph.move_marks VALUES(NEW.id,NEW.revision,NEW.bin_id);
 END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER toy_move BEFORE UPDATE ON qa_lease_graph.entries FOR EACH ROW EXECUTE FUNCTION qa_lease_graph.write_move();
-- Ordinary SQL only, fixed toy action set. A protected subtransaction reports only
-- SQLSTATE and sealed constraint name so the driver need not parse or forward error text.
CREATE FUNCTION qa_lease_graph.trial(action text, target integer, subject integer) RETURNS jsonb
 LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,qa_lease_graph AS $fn$
DECLARE n integer; k text;
BEGIN
 CASE action
 WHEN 'record' THEN
  INSERT INTO qa_lease_graph.entries(id,crew_id,bin_id,caption) VALUES(subject,1,target,'New synthetic note');
 WHEN 'remove' THEN
  DELETE FROM qa_lease_graph.bins WHERE id=target;
 WHEN 'move' THEN
  UPDATE qa_lease_graph.entries SET bin_id=target WHERE id=subject;
 WHEN 'end_crew' THEN
  DELETE FROM qa_lease_graph.crews WHERE id=target;
 ELSE
  RAISE EXCEPTION 'unknown synthetic action';
 END CASE;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN jsonb_build_array('00000',n);
EXCEPTION WHEN foreign_key_violation THEN
 GET STACKED DIAGNOSTICS k=CONSTRAINT_NAME;
 IF k NOT IN ('model_entry_keep','model_pattern_keep') THEN RAISE; END IF;
 RETURN jsonb_build_array('23503',k);
END $fn$;
REVOKE ALL ON SCHEMA qa_lease_graph FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA qa_lease_graph FROM PUBLIC;
INSERT INTO qa_lease_graph.crews VALUES(1,'fixture crew'),(2,'teardown crew'),(3,'untouched crew');
INSERT INTO qa_lease_graph.bins VALUES
 (10,1,'independent empty'),(11,1,'save wins target'),(12,1,'remove wins target'),
 (13,1,'move wins target'),(14,1,'move wins source'),(15,1,'retained pattern target'),
 (16,1,'retained test source'),(17,1,'move out source'),(18,1,'stored alone'),
 (19,1,'retained historical'),(22,1,'remove wins move target'),(23,1,'remove wins move source'),
 (30,2,'own entries and patterns'),(40,3,'untouched scope');
INSERT INTO qa_lease_graph.bin_members SELECT id,id+100 FROM qa_lease_graph.bins;
INSERT INTO qa_lease_graph.bin_views SELECT id+100,id,true FROM qa_lease_graph.bins UNION ALL SELECT id+200,id,false FROM qa_lease_graph.bins;
INSERT INTO qa_lease_graph.patterns VALUES(50,1,15,true,'retained, no entry'),(51,1,19,true,'retained historical'),
 (52,2,30,false,'owned by teardown crew'),(53,3,40,false,'untouched pattern'),
 (54,1,NULL,false,'ordinary grouped no bin');
INSERT INTO qa_lease_graph.entries VALUES(101,1,14,0,false,'movable'),(102,1,16,0,false,'tentative move'),
 (103,1,17,0,false,'explicit move out'),(104,1,18,0,false,'only saved entry'),(105,1,19,0,true,'historical cancelled entry'),
 (106,1,23,0,false,'late move'),(107,2,30,0,false,'teardown entry'),
 (108,3,40,0,false,'independent other crew'),(109,1,NULL,0,false,'grouped without bin');
COMMIT;
