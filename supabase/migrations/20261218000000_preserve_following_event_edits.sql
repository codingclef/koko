-- One transaction; no production data is touched during installation.
-- Caller must set statement_timeout in a prior statement.
DO $install$
DECLARE budget bigint; locks bigint; fn record; actual oid;
BEGIN
 SELECT setting::bigint INTO STRICT budget FROM pg_catalog.pg_settings WHERE name='statement_timeout' AND unit='ms';
 IF budget NOT BETWEEN 1 AND 120000 THEN RAISE EXCEPTION 'A prior bounded statement_timeout is required'; END IF;
 IF NOT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('koko:116-following-checked',0)) THEN RAISE EXCEPTION 'Following migration is busy'; END IF;
 SELECT setting::bigint INTO STRICT locks FROM pg_catalog.pg_settings WHERE name='lock_timeout' AND unit='ms';
 IF locks=0 OR locks>2000 THEN PERFORM pg_catalog.set_config('lock_timeout','2s',true); END IF;
 PERFORM pg_catalog.set_config('search_path','public,pg_catalog',true);
 IF current_setting('server_version_num')::integer < 170000 THEN RAISE EXCEPTION 'PostgreSQL 17 is required'; END IF;
 IF NOT EXISTS(SELECT FROM supabase_migrations.schema_migrations WHERE version='20261217113521' AND name='guard_event_write_scopes') THEN RAISE EXCEPTION 'Required scoped write migration is not recorded'; END IF;
 -- Compare pinned body/signature/owner; never silently patch a different database baseline.
 FOR fn IN SELECT * FROM (VALUES
('assert_event_write_scope(uuid,uuid,uuid)','2225283bb6f21fc7dc1bf6636983dbf9'),
('assert_scoped_event_write(uuid,events,text,date,boolean,uuid,boolean)','84623461d97fc78572255bee5ee72e7a'),
('event_reminder_due_at(timestamp with time zone,boolean,integer)','a51d0699642038aa7e31dfc068911255'),
('insert_series_event_instance(uuid,uuid,uuid,uuid,text,text,boolean,time without time zone,time without time zone,date,integer[],text)','14be10da12d1f8c8bb2049d66a9108de'),
('is_event_reminder_choice(integer,boolean)','80f37875f7616622f2dd4a04f9f80d58'),
('lock_event_for_scoped_write(uuid)','1c49e7f0365e7e9657fb577b6d24df1b')) v(signature,hash) LOOP
  actual:=pg_catalog.to_regprocedure('public.'||fn.signature);
  IF actual IS NULL OR (SELECT proowner FROM pg_catalog.pg_proc WHERE oid=actual)<>current_user::regrole::oid OR md5(pg_catalog.pg_get_functiondef(actual))<>fn.hash THEN RAISE EXCEPTION 'Unexpected baseline function: %',fn.signature; END IF;
 END LOOP;
 FOR fn IN SELECT oid,proname FROM pg_catalog.pg_proc WHERE pronamespace='public'::regnamespace AND proname=ANY(ARRAY['lock_event_for_scoped_write','assert_scoped_event_write','assert_event_write_scope']) LOOP
  IF pg_catalog.has_function_privilege('anon',fn.oid,'EXECUTE') OR pg_catalog.has_function_privilege('authenticated',fn.oid,'EXECUTE') OR pg_catalog.has_function_privilege('service_role',fn.oid,'EXECUTE') THEN RAISE EXCEPTION 'Unexpected helper ACL'; END IF;
 END LOOP;
 IF EXISTS(SELECT FROM pg_catalog.pg_proc WHERE pronamespace='public'::regnamespace AND proname=ANY(ARRAY['following_slot_dates_checked','replan_following_event_slots_checked','apply_following_event_edit_authorized'])) THEN RAISE EXCEPTION 'Following migration already present or partial'; END IF;
 EXECUTE $fn$CREATE FUNCTION public.following_slot_dates_checked(
 first_day date, freq text, step integer, weekdays integer[], monthday integer, nominal_month integer, nominal_day integer, until_day date, lunar_days date[] DEFAULT NULL
) RETURNS date[] LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE last_day date; d date; outdays date[]:='{}'; mstep integer; nth integer; limit_date date;
BEGIN
 IF first_day IS NULL OR step IS NULL OR step<1 OR step>32767 OR freq NOT IN ('daily','weekly','monthly','yearly','lunar_yearly') OR freq IS NULL THEN RAISE EXCEPTION 'invalid_recurrence'; END IF;
 limit_date:=(first_day+CASE WHEN freq IN ('yearly','lunar_yearly') THEN interval '20 years' ELSE interval '2 years' END)::date;
 last_day:=coalesce(until_day,(first_day+CASE WHEN freq IN ('yearly','lunar_yearly') THEN interval '20 years' ELSE interval '1 year' END)::date);
 IF last_day<first_day OR last_day>limit_date THEN RAISE EXCEPTION 'invalid_end_date'; END IF;
 IF freq='weekly' AND (weekdays IS NULL OR cardinality(weekdays) NOT BETWEEN 1 AND 7 OR EXISTS(SELECT FROM unnest(weekdays) x WHERE x IS NULL OR x NOT BETWEEN 0 AND 6) OR cardinality(weekdays)<>(SELECT count(DISTINCT x) FROM unnest(weekdays) x) OR NOT extract(dow FROM first_day)::int=ANY(weekdays)) THEN RAISE EXCEPTION 'incompatible_start'; END IF;
 IF freq='monthly' AND (monthday NOT BETWEEN 1 AND 31 OR monthday IS NULL) THEN RAISE EXCEPTION 'incompatible_start'; END IF;
 IF freq='yearly' AND (nominal_month NOT BETWEEN 1 AND 12 OR nominal_month IS NULL OR nominal_day NOT BETWEEN 1 AND 31 OR nominal_day IS NULL) THEN RAISE EXCEPTION 'incompatible_start'; END IF;
 IF freq='lunar_yearly' THEN
  IF step<>1 OR coalesce(cardinality(lunar_days),0) NOT BETWEEN 1 AND 25 OR lunar_days[1] IS DISTINCT FROM first_day OR EXISTS(SELECT FROM unnest(lunar_days) WITH ORDINALITY a(d,i) WHERE a.d IS NULL OR a.d>last_day OR (a.i>1 AND lunar_days[a.i-1]>=a.d)) THEN RAISE EXCEPTION 'incompatible_start'; END IF;
  RETURN lunar_days;
 END IF;
 -- Evaluate bounded distinct dates, never combine a clamped February date as the following year's nominal anchor.
 FOR d IN SELECT first_day+i FROM generate_series(0,last_day-first_day) i LOOP
  mstep:=(extract(year FROM d)::int-extract(year FROM first_day)::int)*12+extract(month FROM d)::int-extract(month FROM first_day)::int;
  nth:=extract(day FROM date_trunc('month', d::timestamp)+interval '1 month - 1 day')::int;
  IF (freq='daily' AND mod(d-first_day,step)=0)
   OR (freq='weekly' AND mod((d-first_day+extract(dow FROM first_day)::int)/7,step)=0 AND extract(dow FROM d)::int=ANY(weekdays))
   OR (freq='monthly' AND mod(mstep,step)=0 AND extract(day FROM d)::int=least(monthday,nth))
   OR (freq='yearly' AND mod(extract(year FROM d)::int-extract(year FROM first_day)::int,step)=0 AND extract(month FROM d)::int=nominal_month AND extract(day FROM d)::int=least(nominal_day,nth)) THEN
   outdays:=array_append(outdays,d);
  END IF;
 END LOOP;
 IF outdays[1] IS DISTINCT FROM first_day THEN RAISE EXCEPTION 'incompatible_start'; END IF;
 RETURN outdays;
END $$;$fn$;
 EXECUTE $acl$REVOKE ALL ON FUNCTION public.following_slot_dates_checked(date,text,integer,integer[],integer,integer,integer,date,date[]) FROM PUBLIC,anon,authenticated,service_role;$acl$;
 EXECUTE $fn$CREATE FUNCTION public.replan_following_event_slots_checked(
 actor uuid, anchor uuid, expected_series uuid, expected_revision timestamptz, cutoff date,
 first_day date, wanted jsonb, rule_patch jsonb, lunar_dates date[] DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a public.events%rowtype; s public.recurrence_series%rowtype; rule public.recurrence_rules%rowtype; e public.events%rowtype; ns uuid; nr uuid; freq text; iv integer; wd integer[]; md integer; lm integer; ld integer; ll boolean; nt text; label text; base_labels integer; to_end date; first_month integer; first_dom integer; slots date[]; delta int; matched date; t0 timestamptz; t1 timestamptz; offsets integer[]; d date; title_change boolean; materialized date[]; already_shifted boolean; leap_seen boolean; normal boolean; shadow_count integer;
BEGIN
 SELECT * INTO STRICT a FROM public.lock_event_for_scoped_write(anchor);
 PERFORM public.assert_scoped_event_write(actor,a,'following',cutoff,false,NULL,true);
 IF a.series_id IS DISTINCT FROM expected_series OR a.updated_at IS DISTINCT FROM expected_revision OR a.is_cancelled OR a.series_occurrence_date IS DISTINCT FROM cutoff THEN RAISE EXCEPTION 'stale_following_edit'; END IF;
 IF first_day IS NULL OR first_day<cutoff THEN RAISE EXCEPTION 'incompatible_start'; END IF;
 IF jsonb_typeof(wanted) IS DISTINCT FROM 'object' OR (wanted - 'title') <> '{}' OR (rule_patch IS NOT NULL AND (jsonb_typeof(rule_patch)<>'object' OR (rule_patch-ARRAY['freq','interval','daysOfWeek','dayOfMonth','endDate','lunarMonth','lunarDay','lunarLeap'])<>'{}')) THEN RAISE EXCEPTION 'unsupported_following_change'; END IF;
 SELECT * INTO STRICT s FROM public.recurrence_series WHERE id=a.series_id;
 SELECT * INTO STRICT rule FROM public.recurrence_rules WHERE id=s.rule_id FOR UPDATE;
 title_change:=wanted ? 'title' AND wanted->>'title' IS DISTINCT FROM a.title;
 nt:=CASE WHEN title_change THEN wanted->>'title' ELSE s.title END;
 IF nullif(btrim(nt),'') IS NULL THEN RAISE EXCEPTION 'invalid_title'; END IF;
 already_shifted:=first_day=(a.start_at AT TIME ZONE 'Asia/Tokyo')::date AND first_day<>cutoff;
 IF already_shifted THEN first_day:=cutoff; END IF;
 delta:=first_day-cutoff;
 freq:=coalesce(rule_patch->>'freq',rule.freq); iv:=coalesce((rule_patch->>'interval')::int,rule.interval);
 wd:=CASE WHEN freq='weekly' THEN CASE WHEN jsonb_typeof(rule_patch->'daysOfWeek')='array' AND jsonb_array_length(rule_patch->'daysOfWeek')>0 THEN ARRAY(SELECT w::int FROM jsonb_array_elements_text(rule_patch->'daysOfWeek') w ORDER BY w::int) WHEN rule.freq='weekly' AND cardinality(rule.days_of_week)>0 THEN ARRAY(SELECT DISTINCT mod(n+delta,7) FROM unnest(rule.days_of_week) n ORDER BY 1) ELSE ARRAY[extract(dow FROM first_day)::int] END END;
 md:=CASE WHEN freq='monthly' THEN coalesce((rule_patch->>'dayOfMonth')::int,CASE WHEN delta=0 AND rule.freq='monthly' THEN rule.day_of_month END,extract(day FROM first_day)::int) END;
 to_end:=CASE WHEN rule_patch ? 'endDate' THEN (rule_patch->>'endDate')::date ELSE rule.end_date END;
 first_month:=extract(month FROM first_day)::int; first_dom:=extract(day FROM first_day)::int;
 SELECT array_agg(series_occurrence_date ORDER BY series_occurrence_date),bool_or(extract(month FROM series_occurrence_date)=2 AND extract(day FROM series_occurrence_date)=29)
 INTO materialized,leap_seen FROM public.events WHERE series_id=s.id AND series_occurrence_date>=cutoff;
 IF rule_patch IS NOT NULL AND freq='yearly' AND rule.freq='yearly' AND delta=0 AND first_month=2 AND first_dom=28 THEN
  IF leap_seen THEN first_dom:=29; ELSIF NOT EXISTS(SELECT FROM unnest(materialized) dt WHERE extract(month FROM dt)=2 AND extract(day FROM dt)=28 AND extract(day FROM date_trunc('month',dt::timestamp)+interval '1 month - 1 day')=29) AND (rule_patch IS NOT NULL OR to_end IS NULL) THEN RAISE EXCEPTION 'following_conflict'; END IF;
 END IF;
 IF freq='lunar_yearly' THEN
  IF rule.freq='lunar_yearly' AND delta<>0 THEN RAISE EXCEPTION 'incompatible_start'; END IF;
  lm:=coalesce((rule_patch->>'lunarMonth')::int,rule.lunar_month);ld:=coalesce((rule_patch->>'lunarDay')::int,rule.lunar_day);ll:=coalesce((rule_patch->>'lunarLeap')::boolean,rule.lunar_leap);
  IF lm IS NULL OR ld IS NULL OR ll IS NULL OR lm NOT BETWEEN 1 AND 12 OR ld NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION 'incompatible_start'; END IF;
 END IF;
 IF rule_patch IS NULL AND delta=0 THEN slots:=materialized;
 ELSE slots:=public.following_slot_dates_checked(first_day,freq,iv,wd,md,first_month,first_dom,to_end,lunar_dates); END IF;
 SELECT count(DISTINCT jsonb_build_array(e0.label_color)),min(e0.label_color) INTO base_labels,label FROM public.events e0 WHERE e0.series_id=s.id AND e0.series_occurrence_date>=cutoff AND NOT e0.is_cancelled;
 IF base_labels>1 AND EXISTS(SELECT FROM unnest(slots) dt WHERE NOT dt-delta=ANY(materialized)) THEN RAISE EXCEPTION 'following_conflict'; END IF;
 -- Preflight every old slot. Only an untouched ordinary occurrence is eligible to disappear.
 FOR e IN SELECT * FROM public.events WHERE series_id=s.id AND series_occurrence_date>=cutoff ORDER BY series_occurrence_date LOOP
  matched:=e.series_occurrence_date+delta;
  IF NOT matched=ANY(slots) THEN
   t0:=CASE WHEN s.is_all_day THEN (e.series_occurrence_date+time '00:00') AT TIME ZONE 'Asia/Tokyo' ELSE (e.series_occurrence_date+(s.start_time+interval '9 hours')) AT TIME ZONE 'Asia/Tokyo' END;
   t1:=CASE WHEN s.is_all_day THEN t0 ELSE (e.series_occurrence_date+(s.end_time+interval '9 hours')) AT TIME ZONE 'Asia/Tokyo' END;
   IF t1<t0 THEN t1:=t1+interval '1 day'; END IF;
   SELECT coalesce(array_agg(er.remind_minutes_before ORDER BY er.remind_minutes_before),'{}'::integer[]) INTO offsets FROM public.event_reminders er WHERE er.event_id=e.id;
   normal:=NOT e.is_cancelled AND e.title IS NOT DISTINCT FROM s.title AND e.description IS NOT DISTINCT FROM s.description AND e.calendar_id IS NOT DISTINCT FROM s.calendar_id AND e.is_all_day=s.is_all_day AND e.start_at IS NOT DISTINCT FROM t0 AND e.end_at IS NOT DISTINCT FROM t1 AND e.label_color IS NOT DISTINCT FROM label AND offsets=ARRAY(SELECT n FROM unnest(s.reminder_minutes) n ORDER BY n) AND NOT EXISTS(SELECT FROM public.event_votes v WHERE v.event_id=e.id) AND NOT EXISTS(SELECT FROM public.event_reminders er WHERE er.event_id=e.id AND (er.sent_at IS NOT NULL OR er.claimed_at IS NOT NULL OR er.claim_token IS NOT NULL));
   IF normal IS NOT TRUE OR e.id=anchor OR base_labels>1 THEN RAISE EXCEPTION 'following_conflict'; END IF;
  END IF;
 END LOOP;
 INSERT INTO public.recurrence_rules(freq,interval,days_of_week,day_of_month,end_date,lunar_month,lunar_day,lunar_leap) VALUES(freq,iv,wd,md,to_end,lm,ld,ll) RETURNING id INTO nr;
 INSERT INTO public.recurrence_series(family_id,calendar_id,title,description,is_all_day,start_time,end_time,reminder_minutes,rule_id,created_by) VALUES(s.family_id,s.calendar_id,nt,s.description,s.is_all_day,s.start_time,s.end_time,s.reminder_minutes,nr,actor) RETURNING id INTO ns;
 FOR e IN SELECT * FROM public.events WHERE series_id=s.id AND series_occurrence_date>=cutoff ORDER BY series_occurrence_date LOOP
  matched:=e.series_occurrence_date+delta;
  IF NOT matched=ANY(slots) THEN DELETE FROM public.events WHERE id=e.id;
  ELSE UPDATE public.events SET series_id=ns,series_occurrence_date=matched,start_at=e.start_at+make_interval(days=>delta),end_at=e.end_at+make_interval(days=>delta),
   title=CASE WHEN NOT e.is_cancelled AND title_change AND (e.id=anchor OR e.title IS NOT DISTINCT FROM s.title) THEN nt ELSE e.title END WHERE id=e.id;
  END IF;
 END LOOP;
 FOREACH d IN ARRAY slots LOOP
  IF NOT d-delta=ANY(materialized) THEN
   PERFORM public.insert_series_event_instance(ns,s.family_id,actor,s.calendar_id,nt,s.description,s.is_all_day,s.start_time,s.end_time,d,s.reminder_minutes,label);
  END IF;
 END LOOP;
 UPDATE public.recurrence_rules SET end_date=cutoff-1 WHERE id=rule.id AND (end_date IS NULL OR end_date>cutoff-1);
 RETURN ns;
END $$;$fn$;
 EXECUTE $acl$REVOKE ALL ON FUNCTION public.replan_following_event_slots_checked(uuid,uuid,uuid,timestamptz,date,date,jsonb,jsonb,date[]) FROM PUBLIC,anon,authenticated,service_role;$acl$;
 EXECUTE $fn$CREATE FUNCTION public.apply_following_event_edit_authorized(
 actor uuid, anchor uuid, expected_series uuid, expected_revision timestamptz, cutoff date,
 first_day date, wanted jsonb, rule_patch jsonb, lunar_dates date[] DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
 a public.events%rowtype; old public.recurrence_series%rowtype; e public.events%rowtype; ns uuid; info jsonb; original jsonb; old_alarms jsonb; o jsonb; incoming jsonb; alarm jsonb;
 stored_rule jsonb; date_changed boolean;
 old_offsets int[]; target_offsets int[]; base_offsets int[]; anchor_offsets int[]; requested int[]; off int; last_due timestamptz;
 dest uuid; nd text; nt text; lb text; base_label text; labels int; ad boolean; st time; en time; dur interval; olddur interval; when_from timestamptz; when_to timestamptz;
 clock_changed boolean; duration_changed boolean; mode_changed boolean; use_clock boolean; use_duration boolean; use_mode boolean; requested_offsets boolean; cal_changed boolean; desc_changed boolean; label_changed boolean;
 canon_clock boolean; canon_duration boolean; op_clock boolean; op_duration boolean; op_mode boolean; t0 timestamptz; t1 timestamptz; x0 timestamptz; x1 timestamptz; orig_day date; relative int; tokyo text:='Asia/Tokyo'; new_cal uuid; new_title text; new_start timestamptz;
BEGIN
 IF jsonb_typeof(wanted) IS DISTINCT FROM 'object' OR (wanted-ARRAY['title','description','calendarId','labelColor','startAt','endAt','isAllDay','reminderOffsets','clockChanged','durationChanged','startDateChanged','expectedRule'])<>'{}' THEN RAISE EXCEPTION 'unsupported_following_change'; END IF;
 SELECT * INTO STRICT a FROM public.lock_event_for_scoped_write(anchor);
 PERFORM public.assert_scoped_event_write(actor,a,'following',cutoff,wanted?'calendarId',(wanted->>'calendarId')::uuid,true);
 IF a.series_id IS DISTINCT FROM expected_series OR a.updated_at IS DISTINCT FROM expected_revision OR a.series_occurrence_date IS DISTINCT FROM cutoff OR a.is_cancelled THEN RAISE EXCEPTION 'stale_following_edit'; END IF;
 SELECT * INTO STRICT old FROM public.recurrence_series WHERE id=a.series_id;
 IF first_day IS NULL THEN first_day:=cutoff; END IF;
 -- A later split can change this series' end date without touching the open anchor.
 -- The same original rule displayed by the editor must still be current under the parent lock.
 SELECT to_jsonb(rr)-'created_at' INTO STRICT stored_rule FROM public.recurrence_rules rr WHERE rr.id=old.rule_id FOR SHARE;
 IF wanted->'expectedRule' IS DISTINCT FROM stored_rule THEN RAISE EXCEPTION 'stale_following_edit'; END IF;
 date_changed:=coalesce((wanted->>'startDateChanged')::boolean,false);
 IF (NOT date_changed AND first_day<>cutoff) OR (date_changed AND (
     (wanted->>'startAt')::timestamptz IS NULL OR ((wanted->>'startAt')::timestamptz AT TIME ZONE 'Asia/Tokyo')::date<>first_day
 )) THEN RAISE EXCEPTION 'invalid_event_range'; END IF;

 PERFORM 1 FROM public.event_reminders m JOIN public.events et ON et.id=m.event_id WHERE et.series_id=old.id AND et.series_occurrence_date>=cutoff ORDER BY m.id FOR UPDATE OF m;
 -- A dispatch worker can update a reminder without taking its parent series lock. Wait for
 -- any such decision and hold the reminder locks through snapshot and restore.
 PERFORM 1 FROM public.event_reminders er JOIN public.events e0 ON e0.id=er.event_id
  WHERE e0.series_id=old.id AND e0.series_occurrence_date>=cutoff ORDER BY er.id FOR UPDATE OF er;
 -- Capture per-event alarms by exact due instant before any reschedule trigger fires.
 SELECT jsonb_object_agg(e0.id::text,to_jsonb(e0)||jsonb_build_object('alarms',coalesce((
  SELECT jsonb_agg(to_jsonb(er)||jsonb_build_object('due',public.event_reminder_due_at(e0.start_at,e0.is_all_day,er.remind_minutes_before)) ORDER BY er.remind_minutes_before)
   FROM public.event_reminders er WHERE er.event_id=e0.id),'[]'::jsonb))) INTO original
 FROM public.events e0 WHERE e0.series_id=old.id AND e0.series_occurrence_date>=cutoff;
 SELECT count(DISTINCT jsonb_build_array(e0.label_color)),min(e0.label_color) INTO labels,base_label FROM public.events e0 WHERE e0.series_id=old.id AND e0.series_occurrence_date>=cutoff AND NOT e0.is_cancelled;
 desc_changed:=wanted?'description' AND wanted->>'description' IS DISTINCT FROM a.description;
 cal_changed:=wanted?'calendarId' AND (wanted->>'calendarId')::uuid IS DISTINCT FROM a.calendar_id;
 label_changed:=wanted?'labelColor' AND wanted->>'labelColor' IS DISTINCT FROM a.label_color;
 -- The series has no label column. Mixed existing colors make a bulk label change ambiguous.
 IF label_changed AND labels>1 THEN RAISE EXCEPTION 'following_conflict'; END IF;
 nd:=CASE WHEN desc_changed THEN wanted->>'description' ELSE old.description END;
 dest:=CASE WHEN cal_changed THEN (wanted->>'calendarId')::uuid ELSE old.calendar_id END;
 ad:=coalesce((wanted->>'isAllDay')::boolean,old.is_all_day);
 mode_changed:=wanted?'isAllDay' AND (wanted->>'isAllDay')::boolean IS DISTINCT FROM a.is_all_day;
 IF NOT mode_changed THEN ad:=old.is_all_day; END IF;
 when_from:=(wanted->>'startAt')::timestamptz;when_to:=(wanted->>'endAt')::timestamptz;
 IF coalesce((wanted->>'clockChanged')::boolean,false) AND when_from IS NULL OR coalesce((wanted->>'durationChanged')::boolean,false) AND (when_from IS NULL OR when_to IS NULL) THEN RAISE EXCEPTION 'invalid_event_range'; END IF;
 IF when_to<when_from OR when_to-when_from>interval '1 day' THEN RAISE EXCEPTION 'invalid_event_range'; END IF;
 clock_changed:=coalesce((wanted->>'clockChanged')::boolean,false) AND (when_from AT TIME ZONE tokyo)::time IS DISTINCT FROM (a.start_at AT TIME ZONE tokyo)::time;
 duration_changed:=coalesce((wanted->>'durationChanged')::boolean,false) AND (when_to-when_from) IS DISTINCT FROM a.end_at-a.start_at;
 st:=CASE WHEN ad THEN NULL WHEN clock_changed OR mode_changed THEN (when_from AT TIME ZONE 'UTC')::time ELSE old.start_time END;
 olddur:=CASE WHEN old.is_all_day THEN interval '0' ELSE old.end_time-old.start_time END;
 IF olddur<interval '0' THEN olddur:=olddur+interval '1 day'; END IF;
 dur:=CASE WHEN ad THEN interval '0' WHEN duration_changed OR mode_changed THEN when_to-when_from ELSE olddur END;
 -- Series stores wall times, not a day-span column: exactly 24h would look identical to 0h in a later edit. Do not silently collapse it.
 IF (NOT ad AND (st IS NULL OR dur IS NULL OR dur<interval '0' OR dur>=interval '1 day')) THEN RAISE EXCEPTION 'following_conflict'; END IF;
 en:=CASE WHEN ad THEN NULL ELSE (st+dur)::time END;
 base_offsets:=ARRAY(SELECT n FROM unnest(old.reminder_minutes) n ORDER BY n);
 anchor_offsets:=ARRAY(SELECT (j->>'remind_minutes_before')::int FROM jsonb_array_elements(original->(a.id::text)->'alarms') j ORDER BY 1);
 IF wanted?'reminderOffsets' THEN
  IF jsonb_typeof(wanted->'reminderOffsets')<>'array' OR jsonb_array_length(wanted->'reminderOffsets')>64 THEN RAISE EXCEPTION 'invalid_reminder_offsets'; END IF;
  requested:=ARRAY(SELECT DISTINCT n::int FROM jsonb_array_elements_text(wanted->'reminderOffsets') n ORDER BY 1);
  IF EXISTS(SELECT FROM unnest(requested) n WHERE NOT public.is_event_reminder_choice(n,ad)) THEN RAISE EXCEPTION 'invalid_reminder_offsets'; END IF;
 END IF;
 requested_offsets:=requested IS NOT NULL AND requested IS DISTINCT FROM anchor_offsets;
 IF NOT requested_offsets THEN requested:=base_offsets; END IF;
 IF mode_changed AND EXISTS(SELECT FROM unnest(requested) n WHERE NOT public.is_event_reminder_choice(n,ad)) THEN RAISE EXCEPTION 'invalid_reminder_offsets'; END IF;
 IF NOT date_changed AND first_day=cutoff AND rule_patch IS NULL AND NOT (wanted?'title' AND wanted->>'title' IS DISTINCT FROM a.title OR desc_changed OR cal_changed OR label_changed OR mode_changed OR clock_changed OR duration_changed OR requested_offsets) THEN
   RETURN jsonb_build_object('is_changed',false,'series_id',old.id,'family_id',a.family_id,'new_title',a.title,'new_calendar_id',a.calendar_id,'new_start_at',a.start_at);
 END IF;
 ns:=public.replan_following_event_slots_checked(actor,anchor,expected_series,expected_revision,cutoff,first_day,
   CASE WHEN wanted?'title' THEN jsonb_build_object('title',wanted->>'title') ELSE '{}'::jsonb END,rule_patch,lunar_dates);
 UPDATE public.recurrence_series SET calendar_id=dest,description=nd,is_all_day=ad,start_time=st,end_time=en,reminder_minutes=requested WHERE id=ns;
 FOR e IN SELECT * FROM public.events WHERE series_id=ns ORDER BY id LOOP
  o:=original->(e.id::text);
  IF e.is_cancelled THEN CONTINUE; END IF;
  orig_day:=(o->>'series_occurrence_date')::date;
  relative:=CASE WHEN o IS NULL THEN 0 ELSE (e.start_at AT TIME ZONE tokyo)::date-e.series_occurrence_date END;
  old_alarms:=coalesce(o->'alarms','[]'::jsonb);
  old_offsets:=CASE WHEN o IS NULL THEN base_offsets ELSE ARRAY(SELECT (j->>'remind_minutes_before')::int FROM jsonb_array_elements(old_alarms) j ORDER BY 1) END;
  op_mode:=mode_changed AND (o IS NULL OR e.id=anchor OR (o->>'is_all_day')::boolean=old.is_all_day);
  canon_clock:=o IS NULL OR (o->>'is_all_day')::boolean=old.is_all_day AND (old.is_all_day OR ((o->>'start_at')::timestamptz AT TIME ZONE 'UTC')::time=old.start_time);
  canon_duration:=o IS NULL OR ((o->>'end_at')::timestamptz-(o->>'start_at')::timestamptz) IS NOT DISTINCT FROM olddur;
  op_clock:=(clock_changed OR op_mode) AND (e.id=anchor OR canon_clock);
  op_duration:=(duration_changed OR op_mode) AND (e.id=anchor OR canon_duration);
  use_mode:=CASE WHEN op_mode THEN ad ELSE e.is_all_day END;
  IF op_mode AND (NOT canon_clock OR NOT canon_duration) AND e.id<>anchor THEN RAISE EXCEPTION 'following_conflict'; END IF;
  -- Explicit date selection replaces the selected row's previous standalone displacement.
  -- Other matched occurrences keep their relative displacement after the nominal rule shift.
  relative:=CASE WHEN date_changed AND e.id=anchor THEN 0 ELSE relative END;
  t0:=CASE WHEN date_changed AND e.id=anchor THEN
    (first_day + CASE WHEN op_mode AND ad THEN time '00:00'
      WHEN op_clock THEN st+interval '9 hours'
      ELSE (a.start_at AT TIME ZONE tokyo)::time END) AT TIME ZONE tokyo
   WHEN op_mode AND ad THEN (e.series_occurrence_date+relative+time '00:00') AT TIME ZONE tokyo WHEN op_clock THEN (e.series_occurrence_date+relative+(st+interval '9 hours')) AT TIME ZONE tokyo ELSE e.start_at END;
  t1:=CASE WHEN op_duration THEN t0+dur WHEN (op_clock OR (date_changed AND e.id=anchor)) AND e.end_at IS NOT NULL THEN t0+(e.end_at-e.start_at) ELSE e.end_at END;
  UPDATE public.events SET start_at=t0,end_at=t1,is_all_day=use_mode,calendar_id=CASE WHEN cal_changed AND (e.id=anchor OR e.calendar_id IS NOT DISTINCT FROM old.calendar_id) THEN dest ELSE e.calendar_id END,
   description=CASE WHEN desc_changed AND (e.id=anchor OR e.description IS NOT DISTINCT FROM old.description) THEN nd ELSE e.description END,
   label_color=CASE WHEN label_changed AND (e.id=anchor OR e.label_color IS NOT DISTINCT FROM base_label) THEN wanted->>'labelColor' ELSE e.label_color END
   WHERE id=e.id;
  target_offsets:=CASE WHEN requested_offsets AND (e.id=anchor OR old_offsets=base_offsets) THEN requested ELSE old_offsets END;
  IF (mode_changed OR requested_offsets) AND EXISTS(SELECT FROM unnest(target_offsets) n WHERE NOT public.is_event_reminder_choice(n,use_mode)) THEN RAISE EXCEPTION 'following_conflict'; END IF;
  IF NOT (clock_changed OR requested_offsets OR mode_changed OR (date_changed AND e.id=anchor) OR e.start_at IS DISTINCT FROM (o->>'start_at')::timestamptz) THEN CONTINUE; END IF;
  -- A notification handed to a worker cannot be recalled. If its due instant would move
  -- or disappear, let that claim finish rather than issuing the same occurrence twice.
  IF EXISTS(SELECT FROM jsonb_array_elements(old_alarms) q WHERE (q->>'claimed_at' IS NOT NULL OR q->>'claim_token' IS NOT NULL)
    AND q->>'sent_at' IS NULL AND NOT EXISTS(SELECT FROM unnest(target_offsets) n
    WHERE public.event_reminder_due_at(t0,use_mode,n)=(q->>'due')::timestamptz)) THEN RAISE EXCEPTION 'following_conflict'; END IF;
  -- Two-phase assignment preserves alarm IDs when the offset changes but the actual due instant does not.
  -- Reject non-unique due mappings rather than granting duplicate dispatch or dropping a handed-off notification.
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(old_alarms) q GROUP BY q->>'due' HAVING count(*)>1)
    OR EXISTS(SELECT 1 FROM unnest(target_offsets) n GROUP BY public.event_reminder_due_at(t0,use_mode,n) HAVING count(*)>1)
    THEN RAISE EXCEPTION 'following_conflict'; END IF;
  DELETE FROM public.event_reminders er WHERE er.event_id=e.id;
  FOREACH off IN ARRAY target_offsets LOOP
   last_due:=public.event_reminder_due_at(t0,use_mode,off);
   SELECT q INTO alarm FROM jsonb_array_elements(old_alarms) q WHERE (q->>'due')::timestamptz=last_due;
   IF alarm IS NOT NULL THEN
    INSERT INTO public.event_reminders(id,event_id,remind_minutes_before,eligible_from,claimed_at,sent_at,claim_token,created_at)
    VALUES((alarm->>'id')::uuid,e.id,off,(alarm->>'eligible_from')::timestamptz,(alarm->>'claimed_at')::timestamptz,(alarm->>'sent_at')::timestamptz,(alarm->>'claim_token')::uuid,(alarm->>'created_at')::timestamptz);
   ELSE INSERT INTO public.event_reminders(event_id,remind_minutes_before) VALUES(e.id,off); END IF;
  END LOOP;
 END LOOP;
 SELECT e0.calendar_id,e0.title,e0.start_at INTO STRICT new_cal,new_title,new_start FROM public.events e0 WHERE id=anchor;
 RETURN jsonb_build_object('is_changed',coalesce((wanted?'title' AND wanted->>'title' IS DISTINCT FROM a.title) OR desc_changed OR cal_changed OR mode_changed OR clock_changed OR duration_changed OR date_changed OR first_day<>cutoff OR rule_patch IS NOT NULL,false),'series_id',ns,'old_series_id',old.id,'family_id',a.family_id,'new_title',new_title,'new_calendar_id',new_cal,'new_start_at',new_start);
END $$;$fn$;
 EXECUTE $acl$REVOKE ALL ON FUNCTION public.apply_following_event_edit_authorized(uuid,uuid,uuid,timestamptz,date,date,jsonb,jsonb,date[]) FROM PUBLIC,anon,authenticated,service_role;$acl$;
 GRANT EXECUTE ON FUNCTION public.apply_following_event_edit_authorized(uuid,uuid,uuid,timestamptz,date,date,jsonb,jsonb,date[]) TO service_role;
 FOR fn IN SELECT oid,proname FROM pg_catalog.pg_proc WHERE pronamespace='public'::regnamespace AND proname=ANY(ARRAY['following_slot_dates_checked','replan_following_event_slots_checked','apply_following_event_edit_authorized']) LOOP
  IF pg_catalog.has_function_privilege('anon',fn.oid,'EXECUTE') OR pg_catalog.has_function_privilege('authenticated',fn.oid,'EXECUTE') OR pg_catalog.has_function_privilege('service_role',fn.oid,'EXECUTE') IS DISTINCT FROM (fn.proname='apply_following_event_edit_authorized') THEN RAISE EXCEPTION 'Unexpected new ACL'; END IF;
 END LOOP;
END $install$;
