BEGIN;
CREATE TEMP TABLE ensure_fixture_schema(n int);
CREATE FUNCTION pg_temp.following_fixture_edit(series_id uuid, edit jsonb) RETURNS jsonb LANGUAGE sql AS $fn$
 SELECT edit||jsonb_build_object('expectedRule',to_jsonb(r)-'created_at') FROM public.recurrence_rules r
 JOIN public.recurrence_series s ON s.rule_id=r.id WHERE s.id=series_id
$fn$;
COMMIT;
-- Disposable, rolled-back user workflows for KoKo #116. No external service calls.
-- Synthetic only. No real identities, external connection or notification dispatch.
BEGIN;
DO $scenario$
DECLARE actor uuid := gen_random_uuid(); fam uuid; sid uuid; eid uuid; nid uuid; deleted_id uuid; original_id uuid; oldrev timestamptz; alarm_before jsonb; alarm_after jsonb; snapshot jsonb; failed jsonb; dates date[]; before_snapshot jsonb; after_snapshot jsonb;
BEGIN
 IF current_setting('koko.test_fixture', true) IS DISTINCT FROM 'ephemeral-pglite' THEN RAISE EXCEPTION 'disposable only'; END IF;
 INSERT INTO auth.users(id,email) VALUES(actor,actor::text||'@example.invalid');
 INSERT INTO allowed_emails(email,app_role) VALUES(actor::text||'@example.invalid','member');
 INSERT INTO families(name) VALUES ('synthetic following') RETURNING id INTO fam;
 INSERT INTO family_members(family_id,user_id,display_name) VALUES(fam,actor,'Demo');
 SELECT series_id INTO sid FROM public.create_recurring_series_authorized(actor,NULL,'Regular',NULL,'2027-01-04 10:00+09','2027-01-04 11:00+09',false,ARRAY[10],'weekly',1,ARRAY[1,4],NULL,'2027-02-01',NULL);
 SELECT id INTO STRICT eid FROM events WHERE series_id=sid AND series_occurrence_date='2027-01-14';
 UPDATE events SET is_cancelled=true WHERE series_id=sid AND series_occurrence_date='2027-01-21' RETURNING id INTO STRICT deleted_id;
 UPDATE events SET title='Separate title' WHERE series_id=sid AND series_occurrence_date='2027-01-28' RETURNING id INTO STRICT original_id;
 SELECT jsonb_agg(to_jsonb(e) ORDER BY id) INTO before_snapshot FROM events e WHERE series_id=sid AND series_occurrence_date<'2027-01-14';
 SELECT updated_at INTO oldrev FROM events WHERE id=eid;
 SELECT jsonb_agg(to_jsonb(er) ORDER BY id) INTO alarm_before FROM event_reminders er WHERE event_id=original_id;
 -- A separate title on an omitted Monday must fail without any writes.
 UPDATE events SET title='Keep Monday' WHERE series_id=sid AND series_occurrence_date='2027-01-18';
 SELECT jsonb_agg(to_jsonb(e) ORDER BY id) INTO snapshot FROM events e WHERE family_id=fam;
 BEGIN
  PERFORM public.replan_following_event_slots_checked(actor,eid,sid,oldrev,'2027-01-14','2027-01-14','{"title":"Tail"}','{"freq":"weekly","interval":1,"daysOfWeek":[2,4],"endDate":"2027-02-01"}');
  RAISE EXCEPTION 'exception dropped';
 EXCEPTION WHEN raise_exception THEN IF sqlerrm<>'following_conflict' THEN RAISE; END IF; END;
 SELECT jsonb_agg(to_jsonb(e) ORDER BY id) INTO failed FROM events e WHERE family_id=fam;
 IF snapshot IS DISTINCT FROM failed THEN RAISE EXCEPTION 'conflict mutated rows'; END IF;
 UPDATE events SET title='Regular' WHERE series_id=sid AND series_occurrence_date='2027-01-18';
 nid:=public.replan_following_event_slots_checked(actor,eid,sid,oldrev,'2027-01-14','2027-01-14','{"title":"Tail"}','{"freq":"weekly","interval":1,"daysOfWeek":[2,4],"endDate":"2027-02-01"}');
 SELECT jsonb_agg(to_jsonb(e) ORDER BY id) INTO after_snapshot FROM events e WHERE series_id=sid AND series_occurrence_date<'2027-01-14';
 IF before_snapshot IS DISTINCT FROM after_snapshot THEN RAISE EXCEPTION 'old events changed'; END IF;
 SELECT array_agg(series_occurrence_date ORDER BY series_occurrence_date) INTO dates FROM events WHERE series_id=nid AND NOT is_cancelled;
 IF dates<>ARRAY['2027-01-14','2027-01-19','2027-01-26','2027-01-28']::date[] THEN RAISE EXCEPTION 'unexpected active dates: %',dates; END IF;
 IF NOT EXISTS(SELECT FROM events WHERE id=original_id AND series_id=nid AND title='Separate title') OR NOT EXISTS(SELECT FROM events WHERE id=deleted_id AND series_id=nid AND is_cancelled) THEN RAISE EXCEPTION 'exception identity or state lost'; END IF;
 IF EXISTS(SELECT FROM events WHERE series_id=sid AND series_occurrence_date>='2027-01-14') THEN RAISE EXCEPTION 'old tail remains'; END IF;
 SELECT jsonb_agg(to_jsonb(er) ORDER BY id) INTO alarm_after FROM event_reminders er WHERE event_id=original_id;
 IF alarm_before IS NULL OR alarm_before IS DISTINCT FROM alarm_after THEN RAISE EXCEPTION 'alarm identity/state changed'; END IF;
 IF public.following_slot_dates_checked('2027-01-31','monthly',1,NULL,31,1,31,'2027-04-30')<>ARRAY['2027-01-31','2027-02-28','2027-03-31','2027-04-30']::date[] THEN RAISE EXCEPTION 'monthly clamp'; END IF;
 IF NOT '2032-02-29'::date=ANY(public.following_slot_dates_checked('2029-02-28','yearly',1,NULL,NULL,2,29,'2032-03-01')) THEN RAISE EXCEPTION 'leap clamp'; END IF;
 BEGIN PERFORM public.following_slot_dates_checked('2027-02-02','monthly',1,NULL,31,2,2,'2027-04-30'); RAISE EXCEPTION 'invalid first accepted'; EXCEPTION WHEN raise_exception THEN IF sqlerrm<>'incompatible_start' THEN RAISE; END IF; END;
END $scenario$;
ROLLBACK;

-- Synthetic only. No real identities, external connection or notification dispatch.
BEGIN;
DO $scenario$
DECLARE actor uuid := gen_random_uuid(); fam uuid; sid uuid; eid uuid; nid uuid; deleted_id uuid; original_id uuid; oldrev timestamptz; alarm_before jsonb; alarm_after jsonb; snapshot jsonb; failed jsonb; dates date[]; before_snapshot jsonb; after_snapshot jsonb;
BEGIN
 IF current_setting('koko.test_fixture', true) IS DISTINCT FROM 'ephemeral-pglite' THEN RAISE EXCEPTION 'disposable only'; END IF;
 INSERT INTO auth.users(id,email) VALUES(actor,actor::text||'@example.invalid');
 INSERT INTO allowed_emails(email,app_role) VALUES(actor::text||'@example.invalid','member');
 INSERT INTO families(name) VALUES ('synthetic following') RETURNING id INTO fam;
 INSERT INTO family_members(family_id,user_id,display_name) VALUES(fam,actor,'Demo');
 SELECT series_id INTO sid FROM public.create_recurring_series_authorized(actor,NULL,'Regular',NULL,'2027-01-04 10:00+09','2027-01-04 11:00+09',false,ARRAY[10],'weekly',1,ARRAY[1,4],NULL,'2027-02-01',NULL);
 SELECT id INTO STRICT eid FROM events WHERE series_id=sid AND series_occurrence_date='2027-01-14';
 UPDATE events SET is_cancelled=true WHERE series_id=sid AND series_occurrence_date='2027-01-21' RETURNING id INTO STRICT deleted_id;
 UPDATE events SET title='Separate title' WHERE series_id=sid AND series_occurrence_date='2027-01-28' RETURNING id INTO STRICT original_id;
 SELECT jsonb_agg(to_jsonb(e) ORDER BY id) INTO before_snapshot FROM events e WHERE series_id=sid AND series_occurrence_date<'2027-01-14';

 -- Combined start + offset edit keeps absolute trigger 09:50, original alarm ID, and dispatch state.
 UPDATE event_reminders SET claimed_at='2027-01-01 00:59Z', claim_token=gen_random_uuid(), sent_at='2027-01-01 01:00Z', eligible_from='2026-12-01 01:00Z' WHERE event_id=eid;
 SELECT jsonb_agg(to_jsonb(er) ORDER BY id) INTO alarm_before FROM event_reminders er WHERE event_id=eid;
 SELECT updated_at INTO oldrev FROM events WHERE id=eid;
 nid:=(public.apply_following_event_edit_authorized(actor,eid,sid,oldrev,'2027-01-14','2027-01-14',
 pg_temp.following_fixture_edit(sid,'{"title":"Shift","startAt":"2027-01-14T01:05:00Z","endAt":"2027-01-14T02:05:00Z","clockChanged":true,"durationChanged":false,"reminderOffsets":[15]}'),NULL)->>'series_id')::uuid;
 SELECT jsonb_agg(to_jsonb(er) ORDER BY id) INTO alarm_after FROM event_reminders er WHERE event_id=eid;
 IF alarm_after->0->>'id' IS DISTINCT FROM alarm_before->0->>'id' OR alarm_after->0->>'sent_at' IS DISTINCT FROM alarm_before->0->>'sent_at' OR alarm_after->0->>'eligible_from' IS DISTINCT FROM alarm_before->0->>'eligible_from' OR alarm_after->0->>'claimed_at' IS DISTINCT FROM alarm_before->0->>'claimed_at' OR alarm_after->0->>'claim_token' IS DISTINCT FROM alarm_before->0->>'claim_token' OR alarm_after->0->>'remind_minutes_before'<>'15' THEN RAISE EXCEPTION 'unchanged-due state lost'; END IF;
 IF NOT EXISTS(SELECT FROM events WHERE id=eid AND start_at='2027-01-14 10:05+09' AND end_at='2027-01-14 11:05+09') THEN RAISE EXCEPTION 'time not saved'; END IF;
 IF NOT EXISTS(SELECT FROM events WHERE id=deleted_id AND is_cancelled AND series_id=nid) OR NOT EXISTS(SELECT FROM events WHERE id=original_id AND title='Separate title') THEN RAISE EXCEPTION 'per occurrence state lost'; END IF;
 SELECT series_id INTO sid FROM public.create_recurring_series_authorized(actor,NULL,'Overnight',NULL,'2027-01-04 23:30+09','2027-01-05 01:00+09',false,ARRAY[10],'weekly',1,ARRAY[1],NULL,'2027-02-28',NULL);
 SELECT id,updated_at INTO STRICT eid,oldrev FROM events WHERE series_id=sid AND series_occurrence_date='2027-01-18';
 nid:=(public.apply_following_event_edit_authorized(actor,eid,sid,oldrev,'2027-01-18','2027-01-19',pg_temp.following_fixture_edit(sid,'{"startDateChanged":true,"startAt":"2027-01-19T14:30:00Z"}'),NULL)->>'series_id')::uuid;
 IF NOT EXISTS(SELECT FROM events WHERE id=eid AND start_at='2027-01-19 23:30+09' AND end_at='2027-01-20 01:00+09' AND series_id=nid) OR EXISTS(SELECT FROM events WHERE series_id=nid AND end_at-start_at<>interval '90 minutes') THEN RAISE EXCEPTION 'overnight date span lost'; END IF;
 -- An outstanding dispatch may not be invalidated behind a worker's back.
 UPDATE event_reminders SET claimed_at='2027-01-01 01:00Z',claim_token=gen_random_uuid(),sent_at=NULL WHERE event_id=eid;
 SELECT updated_at INTO oldrev FROM events WHERE id=eid;
 SELECT jsonb_agg(to_jsonb(er) ORDER BY id) INTO alarm_before FROM event_reminders er WHERE er.event_id=eid;
 BEGIN
  PERFORM public.apply_following_event_edit_authorized(actor,eid,nid,oldrev,'2027-01-19','2027-01-19',
   pg_temp.following_fixture_edit(nid,'{"reminderOffsets":[30],"clockChanged":false,"durationChanged":false}'),NULL);
  RAISE EXCEPTION 'changed a pending dispatch';
 EXCEPTION WHEN raise_exception THEN IF sqlerrm<>'following_conflict' THEN RAISE; END IF;
 END;
 IF (SELECT jsonb_agg(to_jsonb(er) ORDER BY id) FROM event_reminders er WHERE er.event_id=eid) IS DISTINCT FROM alarm_before THEN RAISE EXCEPTION 'claim changed after decline'; END IF;
 -- Following title revision in the same series (explicitly different timestamp) is refused.
 BEGIN
  PERFORM public.apply_following_event_edit_authorized(actor,eid,nid,oldrev-interval '1 minute','2027-01-19','2027-01-19',pg_temp.following_fixture_edit(nid,'{"title":"stale"}'),NULL);
  RAISE EXCEPTION 'accepted stale revision'; EXCEPTION WHEN raise_exception THEN IF sqlerrm<>'stale_following_edit' THEN RAISE; END IF;
 END;
END $scenario$;
ROLLBACK;

-- Positive and ordinary denied product operations, synthetic identities and entries only.
BEGIN;
DO $case$
DECLARE actor uuid:=gen_random_uuid(); fam uuid; sid uuid; eid uuid; rev timestamptz; ns uuid; before_snapshot jsonb; before_count bigint; prev_alarm jsonb; fromrule uuid; private_calendar uuid; owner2 uuid:=gen_random_uuid(); result jsonb;
BEGIN
 IF current_setting('koko.test_fixture',true) IS DISTINCT FROM 'ephemeral-pglite' THEN RAISE EXCEPTION 'disposable only'; END IF;
 INSERT INTO auth.users(id,email) VALUES(actor,actor::text||'@example.invalid');
 INSERT INTO allowed_emails(email,app_role) VALUES(actor::text||'@example.invalid','member');
 INSERT INTO families(name) VALUES('Synthetic edge cases') RETURNING id INTO fam;
 INSERT INTO family_members(family_id,user_id,display_name) VALUES(fam,actor,'Demo');
 -- The existing generator may encode month-end based on the series' nominal day, not the current visible day.
 SELECT series_id INTO sid FROM public.create_recurring_series_authorized(actor,NULL,'Month end',NULL,'2027-01-31 10:00+09','2027-01-31 11:00+09',false,'{}','monthly',1,NULL,31,'2027-05-31',NULL);
 SELECT id,updated_at INTO STRICT eid,rev FROM events WHERE series_id=sid AND series_occurrence_date='2027-02-28';
 ns:=(public.apply_following_event_edit_authorized(actor,eid,sid,rev,'2027-02-28','2027-02-28',pg_temp.following_fixture_edit(sid,'{}'),'{"freq":"monthly","interval":1,"dayOfMonth":31,"endDate":"2027-06-30"}')->>'series_id')::uuid;
 IF (SELECT array_agg(series_occurrence_date ORDER BY series_occurrence_date) FROM events WHERE series_id=ns) IS DISTINCT FROM ARRAY['2027-02-28','2027-03-31','2027-04-30','2027-05-31','2027-06-30']::date[] THEN RAISE EXCEPTION 'month-end re-edit lost'; END IF;
 SELECT updated_at INTO rev FROM events WHERE id=eid;
 sid:=ns; ns:=(public.apply_following_event_edit_authorized(actor,eid,sid,rev,'2027-02-28','2027-02-28',pg_temp.following_fixture_edit(sid,'{}'),'{"freq":"monthly","interval":1,"dayOfMonth":31,"endDate":null}')->>'series_id')::uuid;
 IF (SELECT r.end_date FROM recurrence_series s JOIN recurrence_rules r ON r.id=s.rule_id WHERE s.id=ns) IS NOT NULL OR NOT EXISTS(SELECT FROM events WHERE series_id=ns AND series_occurrence_date='2028-01-31') THEN RAISE EXCEPTION 'clearing explicit end lost rule or materialization'; END IF;
 SELECT series_id INTO sid FROM public.create_recurring_series_authorized(actor,NULL,'Leap',NULL,'2028-02-29 10:00+09','2028-02-29 11:00+09',false,'{}','yearly',1,NULL,NULL,'2032-03-01',NULL);
 SELECT id,updated_at INTO STRICT eid,rev FROM events WHERE series_id=sid AND series_occurrence_date='2029-02-28';
 ns:=(public.apply_following_event_edit_authorized(actor,eid,sid,rev,'2029-02-28','2029-02-28',pg_temp.following_fixture_edit(sid,'{}'),'{"freq":"yearly","interval":1,"endDate":"2036-03-01"}')->>'series_id')::uuid;
 IF NOT EXISTS(SELECT FROM events WHERE series_id=ns AND series_occurrence_date='2032-02-29') OR NOT EXISTS(SELECT FROM events WHERE series_id=ns AND series_occurrence_date='2036-02-29') THEN RAISE EXCEPTION 'nominal leap day lost'; END IF;
 SELECT series_id INTO sid FROM public.create_lunar_recurring_series_authorized(actor,NULL,'추석',NULL,'2027-09-15 10:00+09','2027-09-15 11:00+09',false,'{}',8,15,false,'2030-12-31',ARRAY['2027-09-15','2028-10-03','2029-09-22','2030-09-12']::date[],NULL);
 SELECT id,updated_at INTO STRICT eid,rev FROM events WHERE series_id=sid AND series_occurrence_date='2028-10-03';
 UPDATE events SET is_cancelled=true WHERE series_id=sid AND series_occurrence_date='2029-09-22';
 ns:=(public.apply_following_event_edit_authorized(actor,eid,sid,rev,'2028-10-03','2028-10-03',pg_temp.following_fixture_edit(sid,'{}'),'{"freq":"lunar_yearly","interval":1,"lunarMonth":8,"lunarDay":15,"lunarLeap":false,"endDate":"2030-12-31"}',ARRAY['2028-10-03','2029-09-22','2030-09-12']::date[])->>'series_id')::uuid;
 IF NOT EXISTS(SELECT FROM events WHERE series_id=ns AND is_cancelled AND series_occurrence_date='2029-09-22') OR NOT EXISTS(SELECT FROM events WHERE series_id=sid AND series_occurrence_date='2027-09-15') THEN RAISE EXCEPTION 'lunar split changed old or cancelled occurrence'; END IF;
 -- Previously moved single occurrence: no date-edit intent on a subsequent title-only following save.
 SELECT series_id INTO sid FROM public.create_recurring_series_authorized(actor,NULL,'Monday',NULL,'2027-01-04 10:00+09','2027-01-04 11:00+09',false,ARRAY[10],'weekly',1,ARRAY[1],NULL,'2027-02-01',NULL);
 UPDATE events SET start_at=start_at+interval '2 days',end_at=end_at+interval '2 days' WHERE series_id=sid AND series_occurrence_date='2027-01-18' RETURNING id,updated_at INTO STRICT eid,rev;
 ns:=(public.apply_following_event_edit_authorized(actor,eid,sid,rev,'2027-01-18','2027-01-18',pg_temp.following_fixture_edit(sid,'{"title":"Moved anchor title","clockChanged":false,"durationChanged":false,"startAt":"2027-01-20T01:00:00Z","endAt":"2027-01-20T02:00:00Z"}'),NULL)->>'series_id')::uuid;
 IF NOT EXISTS(SELECT FROM events WHERE id=eid AND series_id=ns AND series_occurrence_date='2027-01-18' AND start_at='2027-01-20 10:00+09') OR NOT EXISTS(SELECT FROM events WHERE series_id=ns AND series_occurrence_date='2027-01-25' AND start_at='2027-01-25 10:00+09') THEN RAISE EXCEPTION 'moved anchor displaced series'; END IF;
 -- A label-only save must not be returned as a push-worthy change.
 SELECT updated_at INTO rev FROM events WHERE id=eid;
 result:=public.apply_following_event_edit_authorized(actor,eid,ns,rev,'2027-01-18','2027-01-18',pg_temp.following_fixture_edit(ns,'{"labelColor":"#10b981"}'),NULL);
 IF (result->>'is_changed')::boolean OR NOT EXISTS(SELECT FROM events WHERE id=eid AND label_color='#10b981') THEN RAISE EXCEPTION 'label-only edit notification contract'; END IF;
 ns:=(result->>'series_id')::uuid;
 -- A normal family-member edit must refuse if any affected occurrence, even a cancelled one,
 -- belongs to a private calendar that member cannot edit. All identities are synthetic.
 INSERT INTO auth.users(id,email) VALUES(owner2,owner2::text||'@example.invalid');
 INSERT INTO family_members(family_id,user_id,display_name) VALUES(fam,owner2,'Owner');
 INSERT INTO calendars(family_id,created_by,name,color) VALUES(fam,owner2,'Private','#22c55e') RETURNING id INTO private_calendar;
 INSERT INTO calendar_members(calendar_id,user_id) VALUES(private_calendar,owner2);
 UPDATE events SET calendar_id=private_calendar,is_cancelled=true WHERE series_id=ns AND series_occurrence_date='2027-01-25';
 SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) INTO before_snapshot FROM events e WHERE e.family_id=fam;
 SELECT updated_at INTO rev FROM events WHERE id=eid;
 BEGIN
  PERFORM public.apply_following_event_edit_authorized(actor,eid,ns,rev,'2027-01-18','2027-01-18',pg_temp.following_fixture_edit(ns,'{"title":"Denied"}'),NULL);
  RAISE EXCEPTION 'unexpected permission result';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'forbidden' THEN RAISE; END IF;
 END;
 IF (SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM events e WHERE e.family_id=fam) IS DISTINCT FROM before_snapshot THEN RAISE EXCEPTION 'denied edit changed data'; END IF;
END $case$;
ROLLBACK;

BEGIN;
DO $v2$
DECLARE a uuid:=gen_random_uuid(); fam uuid; s uuid; n uuid; target uuid; later uuid; rev timestamptz; later_rev timestamptz; snapshot jsonb; stable jsonb;
BEGIN
 INSERT INTO auth.users(id,email) VALUES(a,a||'@example.invalid');
 INSERT INTO allowed_emails(email,app_role) VALUES(a||'@example.invalid','member');
 INSERT INTO families(name) VALUES('v2 synthetic') RETURNING id INTO fam;
 INSERT INTO family_members(family_id,user_id,display_name) VALUES(fam,a,'Actor');
 SELECT series_id INTO s FROM public.create_recurring_series_authorized(a,NULL,'anchor',NULL,'2027-01-04 23:30:12+09','2027-01-05 01:00:12+09',false,ARRAY[10],'weekly',1,ARRAY[1],NULL,'2027-02-12',NULL);
 UPDATE events SET start_at=start_at+interval '2 days',end_at=end_at+interval '2 days' WHERE series_id=s AND series_occurrence_date='2027-01-18' RETURNING id,updated_at INTO STRICT target,rev;
 UPDATE events SET start_at=start_at+interval '1 day',end_at=end_at+interval '1 day' WHERE series_id=s AND series_occurrence_date='2027-01-25' RETURNING id INTO STRICT later;
 n:=(public.apply_following_event_edit_authorized(a,target,s,rev,'2027-01-18','2027-01-21',
 pg_temp.following_fixture_edit(s,'{"startDateChanged":true,"startAt":"2027-01-21T14:30:00Z","endAt":"2027-01-21T16:00:00Z"}'),NULL)->>'series_id')::uuid;
 IF NOT EXISTS(SELECT FROM events WHERE id=target AND series_id=n AND series_occurrence_date='2027-01-21' AND start_at='2027-01-21 23:30:12+09' AND end_at='2027-01-22 01:00:12+09') THEN RAISE EXCEPTION 'anchor date and duration'; END IF;
 IF NOT EXISTS(SELECT FROM events WHERE id=later AND series_id=n AND series_occurrence_date='2027-01-28' AND start_at='2027-01-29 23:30:12+09') THEN RAISE EXCEPTION 'other displacement'; END IF;
 UPDATE events SET start_at=start_at+interval '2 days',end_at=end_at+interval '2 days' WHERE id=target RETURNING updated_at INTO rev;
 s:=n;
 n:=(public.apply_following_event_edit_authorized(a,target,s,rev,'2027-01-21','2027-01-21',
 pg_temp.following_fixture_edit(s,'{"startDateChanged":true,"startAt":"2027-01-21T14:30:00Z"}'),NULL)->>'series_id')::uuid;
 IF n=s OR NOT EXISTS(SELECT FROM events WHERE id=target AND start_at='2027-01-21 23:30:12+09') THEN RAISE EXCEPTION 'return to nominal date'; END IF;
 s:=n;
 SELECT updated_at INTO rev FROM events WHERE id=target;
 SELECT updated_at INTO later_rev FROM events WHERE id=later;
 snapshot:=pg_temp.following_fixture_edit(s,'{"title":"old editor"}');
 PERFORM public.apply_following_event_edit_authorized(a,later,s,later_rev,'2027-01-28','2027-01-28',pg_temp.following_fixture_edit(s,'{"title":"newer split"}'),NULL);
 IF NOT EXISTS(SELECT FROM events WHERE id=target AND series_id=s AND updated_at=rev) THEN RAISE EXCEPTION 'fixture changed anchor'; END IF;
 SELECT jsonb_agg(to_jsonb(e) ORDER BY id) INTO stable FROM events e WHERE family_id=fam;
 BEGIN
  PERFORM public.apply_following_event_edit_authorized(a,target,s,rev,'2027-01-21','2027-01-21',snapshot,'{"freq":"weekly","daysOfWeek":[4],"interval":1,"endDate":"2027-02-12"}');
  RAISE EXCEPTION 'stale parent rule accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'stale_following_edit' THEN RAISE; END IF;
 END;
 IF (SELECT jsonb_agg(to_jsonb(e) ORDER BY id) FROM events e WHERE family_id=fam) IS DISTINCT FROM stable THEN RAISE EXCEPTION 'stale edit changed rows'; END IF;

 SELECT series_id INTO s FROM public.create_recurring_series_authorized(a,NULL,'two colors',NULL,'2027-02-01 10:00+09','2027-02-01 11:00+09',false,'{}','weekly',1,ARRAY[1],NULL,'2027-02-08','#3b82f6');
 SELECT id,updated_at INTO STRICT target,rev FROM events WHERE series_id=s AND series_occurrence_date='2027-02-01';
 UPDATE events SET label_color='#ef4444' WHERE series_id=s AND series_occurrence_date='2027-02-08';
 SELECT jsonb_agg(to_jsonb(e) ORDER BY id) INTO stable FROM events e WHERE family_id=fam;
 BEGIN
  PERFORM public.apply_following_event_edit_authorized(a,target,s,rev,'2027-02-01','2027-02-01',pg_temp.following_fixture_edit(s,'{"labelColor":"#10b981"}'),NULL);
  RAISE EXCEPTION 'mixed color guessed';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'following_conflict' THEN RAISE; END IF;
 END;
 IF (SELECT jsonb_agg(to_jsonb(e) ORDER BY id) FROM events e WHERE family_id=fam) IS DISTINCT FROM stable THEN RAISE EXCEPTION 'ambiguous edit changed rows'; END IF;
END $v2$;
ROLLBACK;
DROP FUNCTION pg_temp.following_fixture_edit(uuid,jsonb);
DROP TABLE pg_temp.ensure_fixture_schema;
