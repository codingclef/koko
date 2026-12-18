#!/usr/bin/env python3
"""KoKo #116 stock-runner browser -> actual Next PATCH -> disposable Postgres smoke."""
import datetime as dt
import json
import os
import re
import secrets
import subprocess
import sys
import uuid
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, ProxyHandler, build_opener

from playwright.sync_api import sync_playwright, expect

TZ = dt.timezone(dt.timedelta(hours=9))
APP = "http://127.0.0.1:3210"
API = "http://127.0.0.1:54321"
DOCKER_SOCKET = "unix:///var/run/docker.sock"
MARKER = "koko-following-a6d27c68"
DB = os.environ.get("KOKO_QA_DB_CONTAINER", "")
ANON = os.environ.get("KOKO_QA_ANON_KEY", "")
SERVICE = os.environ.get("KOKO_QA_SERVICE_KEY", "")
MARK = os.environ.get("KOKO_QA_DB_MARKER", "")
STAGE = "preflight"
class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

OPEN = build_opener(ProxyHandler({}), NoRedirect())


def need(ok):
    if not ok:
        raise RuntimeError("fixture invariant")


def sql(text):
    arg = ["docker", "--host", DOCKER_SOCKET, "exec", "-i", DB, "psql",
           "-XqAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"]
    r = subprocess.run(arg, input="SET TIME ZONE 'UTC';\n" + text + "\n",
                       capture_output=True, encoding="utf-8", timeout=40, check=False)
    need(r.returncode == 0)
    return r.stdout.strip()


def jsql(query):
    return json.loads(sql(query))


def request(origin, path, method="GET", obj=None, token=None, service=False):
    need(origin in (APP, API) and path.startswith("/") and not path.startswith("//"))
    headers = {"Content-Type": "application/json"}
    if origin == API:
        headers["apikey"] = SERVICE if service else ANON
    if token is not None:
        headers["Authorization"] = "Bearer " + token
    data = json.dumps(obj).encode("utf-8") if obj is not None else None
    try:
        with OPEN.open(Request(origin + path, data=data, method=method, headers=headers), timeout=18) as rsp:
            raw = rsp.read()
            return rsp.status, json.loads(raw) if raw else None
    except HTTPError as exc:
        return exc.code, None


def dtiso(day, clock="10:00"):
    return dt.datetime.fromisoformat(day.isoformat() + "T" + clock + ":00").replace(tzinfo=TZ).isoformat()


def add(day, n):
    return day + dt.timedelta(days=n)


def safe_uuid(text):
    return str(uuid.UUID(str(text)))


def quote(text):
    return "'" + str(text).replace("'", "''") + "'"


def snapshot(family):
    return jsql("SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY id), '[]') FROM public.events e "
                "WHERE family_id=" + quote(family) + "::uuid;")


def alarm_snapshot(family, ids=None):
    clause = "" if ids is None else " AND e.id IN (" + ",".join(quote(x) for x in ids) + ")"
    return jsql("SELECT coalesce(jsonb_agg(to_jsonb(er) ORDER BY er.id), '[]') "
                "FROM public.event_reminders er JOIN public.events e ON e.id=er.event_id "
                "WHERE e.family_id=" + quote(family) + "::uuid" + clause + ";")


def user_and_family(tag):
    email = "koko116-" + tag + "-" + secrets.token_hex(6) + "@example.invalid"
    password = "LocalQa!" + secrets.token_urlsafe(28)
    st, user = request(API, "/auth/v1/admin/users", "POST",
                       {"email": email, "password": password, "email_confirm": True},
                       token=SERVICE, service=True)
    need(st in (200, 201) and isinstance(user, dict))
    actor = safe_uuid(user["id"])
    fam = str(uuid.uuid4())
    sql("BEGIN; "
        "INSERT INTO public.allowed_emails(email,app_role) VALUES(" + quote(email) + ",'member'); "
        "INSERT INTO public.families(id,name) VALUES(" + quote(fam) + ",'KoKo #116 local fixture'); "
        "INSERT INTO public.family_members(family_id,user_id,display_name) VALUES(" +
        quote(fam) + "," + quote(actor) + ",'Synthetic QA'); COMMIT;")
    st, session = request(API, "/auth/v1/token?grant_type=password", "POST",
                          {"email": email, "password": password})
    need(st == 200 and isinstance(session, dict) and session.get("access_token"))
    session["expires_at"] = int(dt.datetime.now(dt.timezone.utc).timestamp()) + int(session["expires_in"])
    return actor, fam, session


def seed(actor, first, title, last, begin="10:00", end="11:00", next_day=False, days=(1, 4)):
    value = sql("SELECT series_id FROM public.create_recurring_series_authorized(" +
                quote(actor) + "::uuid,NULL," + quote(title) + ",NULL," + quote(dtiso(first, begin)) +
                "::timestamptz," + quote(dtiso(add(first, int(next_day)), end)) +
                "::timestamptz,false,ARRAY[10],'weekly',1,ARRAY[" + ",".join(map(str, days)) +
                "],NULL," + quote(last) + "::date,NULL);")
    return safe_uuid(value)


def recurrence_snapshot(family):
    return jsql("SELECT jsonb_build_object("
                "'series',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) "
                "FROM public.recurrence_series s WHERE s.family_id=" + quote(family) + "), '[]'::jsonb), "
                "'rules',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM public.recurrence_rules r "
                "WHERE EXISTS (SELECT 1 FROM public.recurrence_series s WHERE s.rule_id=r.id "
                "AND s.family_id=" + quote(family) + ")), '[]'::jsonb));")


def for_day(rows, day, series=None):
    matched = [r for r in rows if r.get("series_occurrence_date") == day.isoformat()
               and (series is None or r.get("series_id") == series)]
    need(len(matched) == 1)
    return matched[0]


def rule(series):
    val = jsql("SELECT to_jsonb(r)-'created_at' FROM public.recurrence_rules r "
               "JOIN public.recurrence_series s ON s.rule_id=r.id WHERE s.id=" + quote(series) + ";")
    need(isinstance(val, dict))
    return val


def payload(row, target, end_date, start, end, *, start_shift=False, time_shift=False,
            duration_shift=False, **other):
    return {"scope": "following", "anchorOccurrenceDate": row["series_occurrence_date"],
            "expectedSeriesId": row["series_id"], "expectedRevision": row["updated_at"],
            "expectedRule": rule(row["series_id"]), "localStartDate": target.isoformat(),
            "localEndDate": end_date.isoformat(), "startAt": start, "endAt": end,
            "followingIntent": {"startDateChanged": start_shift, "clockChanged": time_shift,
                                "durationChanged": duration_shift}, **other}


def patch(row, data, session):
    st, _ = request(APP, "/api/events/" + safe_uuid(row["id"]), "PATCH", data,
                    token=session["access_token"])
    return st


def normal_start(today):
    # Keep anchor in the month already displayed by the real client.
    first = today.replace(day=1)
    return add(first, (0 - first.weekday()) % 7)


def verify_norecipients():
    need(sql("SELECT count(*) FROM public.push_subscriptions;") == "0")


def browser_change(first, anchor_day, anchor_id, old_title, title, session, family):
    chrome = Path("/usr/bin/google-chrome")
    if not chrome.is_file():
        chrome = Path("/usr/bin/chromium")
    need(chrome.is_file() and os.access(chrome, os.X_OK))
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(chrome), headless=True, args=[
            "--disable-background-networking", "--no-proxy-server",
            "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost",
        ])
        ctx = browser.new_context(viewport={"width": 393, "height": 740},
                                  timezone_id="Asia/Tokyo", locale="ko-KR", service_workers="block")
        ctx.route("**/*", lambda r: r.continue_() if
                  (r.request.url.startswith(APP + "/") or r.request.url.startswith(API + "/"))
                  else r.abort())
        script = ("if (location.origin === " + json.dumps(APP) + ") {"
                  "if (!localStorage.getItem('sb-127-auth-token')) localStorage.setItem("
                  "'sb-127-auth-token', " + json.dumps(json.dumps(session)) + ");}")
        ctx.add_init_script(script)
        day_korean = f"{anchor_day.year}년 {anchor_day.month}월 {anchor_day.day}일"
        def open_following_editor(p):
            p.goto(APP + "/calendar", wait_until="domcontentloaded", timeout=25000)
            date = p.get_by_role("button", name=day_korean, exact=True)
            expect(date).to_be_visible(timeout=17000)
            date.click()
            day_sheet = p.get_by_role("dialog")
            expect(day_sheet).to_be_visible(timeout=10000)
            day_sheet.get_by_role("button", name=re.compile(re.escape(old_title))).click()
            p.get_by_role("button", name="일정 수정", exact=True).click()
            p.get_by_role("button", name="이후 모든 일정", exact=True).click()
            form = p.get_by_role("dialog", name="일정 수정", exact=True)
            expect(form.get_by_label("제목", exact=True)).to_have_value(old_title, timeout=10000)
            return form

        page = ctx.new_page()
        stale_page = ctx.new_page()
        form = open_following_editor(page)
        stale_form = open_following_editor(stale_page)
        stale_draft = "Fixture stale browser draft must remain"
        stale_form.get_by_label("제목", exact=True).fill(stale_draft)

        # The product exposes Recurrence only in the three supported scopes, including following.
        form.get_by_label("제목", exact=True).fill(title)
        form.get_by_role("button", name=re.compile(r"^반복")).click()
        page.get_by_role("dialog", name="반복 선택", exact=True).get_by_role(
            "button", name=re.compile("사용자화")).click()
        custom = page.get_by_role("dialog", name="반복 사용자화", exact=True)
        expect(custom).to_be_visible(timeout=9000)
        custom.get_by_role("button", name="월요일", exact=True).click()
        custom.get_by_role("button", name="화요일", exact=True).click()
        custom.get_by_role("button", name="완료", exact=True).click()
        expect(custom).to_have_count(0)

        def patch_response(res):
            return res.url == APP + "/api/events/" + anchor_id and res.request.method == "PATCH"
        with page.expect_response(patch_response, timeout=18000) as sent:
            form.get_by_role("button", name="저장", exact=True).click()
        res = sent.value
        sent_body = res.request.post_data_json
        need(res.status == 204 and sent_body["scope"] == "following")
        need(sent_body["recurrence"]["freq"] == "weekly" and
             sorted(sent_body["recurrence"]["daysOfWeek"]) == [2, 4])
        expect(form).to_have_count(0, timeout=9000)
        page.reload(wait_until="domcontentloaded", timeout=25000)
        expect(page.get_by_role("button", name=day_korean, exact=True)).to_be_visible(timeout=16000)
        page.get_by_role("button", name=day_korean, exact=True).click()
        expect(page.get_by_role("dialog").get_by_role("button", name=re.compile(re.escape(title)))).to_be_visible()
        past = f"{first.year}년 {first.month}월 {first.day}일"
        page.keyboard.press("Escape")
        expect(page.get_by_role("dialog")).to_have_count(0)
        page.get_by_role("button", name=past, exact=True).click()
        expect(page.get_by_role("dialog").get_by_role("button", name=re.compile(re.escape(old_title)))).to_be_visible()
        winner_state = snapshot(family)
        winner_alarms = alarm_snapshot(family)
        winner_metadata = recurrence_snapshot(family)
        with stale_page.expect_response(patch_response, timeout=18000) as rejected:
            stale_form.get_by_role("button", name="저장", exact=True).click()
        need(rejected.value.status == 409)
        expect(stale_form.get_by_text("입력한 내용은 남아 있어요.", exact=False)).to_be_visible()
        expect(stale_form.get_by_label("제목", exact=True)).to_have_value(stale_draft)
        need(snapshot(family) == winner_state and alarm_snapshot(family) == winner_alarms
             and recurrence_snapshot(family) == winner_metadata)
        print("PASS stale rendered editor: visible conflict and retained draft; SQL unchanged", flush=True)
        browser.close()


def run():
    global STAGE
    need(os.environ.get("KOKO_QA_SYNTHETIC_ONLY") == "1" and MARK == MARKER)
    need(re.fullmatch(r"supabase_db_koko_116_qa_[a-z0-9_]{6,24}", DB))
    need(ANON and SERVICE and ANON != SERVICE and os.path.exists("/var/run/docker.sock"))
    guard = sql("SELECT current_database() = 'postgres' AND inet_server_addr() IS NULL "
                "AND current_setting('server_version_num')::int BETWEEN 170000 AND 179999 "
                "AND (SELECT marker FROM koko_qa_control.singleton)=" + quote(MARKER) + ";")
    need(guard == "t")
    verify_norecipients()
    STAGE = "synthetic-auth-seed"
    today = dt.datetime.now(TZ).date()
    first = normal_start(today)
    cutoff, cancelled, edited = add(first, 10), add(first, 17), add(first, 24)
    actor, family, session = user_and_family("ui")
    title0, title1 = "Fixture recurring visible", "Fixture browser saved"
    series = seed(actor, first, title0, add(first, 31))
    rows = snapshot(family)
    anchor = for_day(rows, cutoff, series)
    c = for_day(rows, cancelled, series)
    e = for_day(rows, edited, series)
    sql("UPDATE public.events SET is_cancelled=true WHERE id=" + quote(c["id"]) + "; "
        "UPDATE public.events SET title='Fixture individual rename' WHERE id=" + quote(e["id"]) + ";")
    before = snapshot(family)
    past_before = [r for r in before if r["series_occurrence_date"] < cutoff.isoformat()]
    past_ids = [safe_uuid(r["id"]) for r in past_before]
    past_alarms = alarm_snapshot(family, past_ids)
    exception_alarm = alarm_snapshot(family, [safe_uuid(e["id"])])
    need(bool(past_ids and past_alarms and exception_alarm))
    # Snapshot the first tab's intended submission prior to modifying the same anchor from the browser.
    stale = payload(anchor, cutoff, cutoff, dtiso(cutoff), dtiso(cutoff, "11:00"),
                    title="Fixture stale title")

    STAGE = "browser-save-reload"
    browser_change(first, cutoff, safe_uuid(anchor["id"]), title0, title1, session, family)
    after = snapshot(family)
    preserved = [r for r in after if r["series_occurrence_date"] < cutoff.isoformat()]
    need(preserved == past_before and alarm_snapshot(family, past_ids) == past_alarms)
    new_anchor = next(r for r in after if r["id"] == anchor["id"])
    new_series = safe_uuid(new_anchor["series_id"])
    need(new_series != series and new_anchor["title"] == title1)
    byid = {r["id"]: r for r in after}
    need(byid[c["id"]]["is_cancelled"] and byid[c["id"]]["series_id"] == new_series)
    need(byid[e["id"]]["title"] == "Fixture individual rename" and byid[e["id"]]["series_id"] == new_series)
    need(alarm_snapshot(family, [safe_uuid(e["id"])]) == exception_alarm)
    need(not any(r for r in after if r["series_id"] == series and r["series_occurrence_date"] >= cutoff.isoformat()))
    active = sorted(r["series_occurrence_date"] for r in after
                    if r["series_id"] == new_series and not r["is_cancelled"])
    expected = [add(first, n).isoformat() for n in (10, 15, 22, 24, 29, 31)]
    need(active == expected and sorted(rule(new_series)["days_of_week"]) == [2, 4])
    print("PASS rendered weekday pattern save/readback: exact active dates, past and both exceptions", flush=True)

    STAGE = "stale-route-rejection"
    alarms = alarm_snapshot(family)
    metadata = recurrence_snapshot(family)
    need(bool(metadata["rules"] and metadata["series"]))
    need(patch(anchor, stale, session) == 409)
    need(snapshot(family) == after and alarm_snapshot(family) == alarms
         and recurrence_snapshot(family) == metadata)
    print("PASS stale Next PATCH returns 409, no SQL change", flush=True)

    STAGE = "midnight-utc-boundary"
    actor2, family2, session2 = user_and_family("time")
    first2 = first
    series2 = seed(actor2, first2, "Fixture midnight original", add(first2, 28),
                   begin="23:45", end="00:15", next_day=True, days=(1,))
    cutoff2 = add(first2, 7)
    target2 = add(cutoff2, 1)
    began, ended = dtiso(target2, "23:50"), dtiso(add(target2, 1), "00:20")
    initial2 = snapshot(family2)
    anchor2 = for_day(initial2, cutoff2, series2)
    midnight = payload(anchor2, target2, add(target2, 1), began, ended,
                       start_shift=True, time_shift=True, title="Fixture midnight saved",
                       recurrence={"freq":"weekly", "interval":1, "daysOfWeek":[2],
                                   "endDate":add(first2, 28).isoformat()})
    need(patch(anchor2, midnight, session2) == 204)
    last = snapshot(family2)
    output = next(r for r in last if r["id"] == anchor2["id"])
    need(output["series_occurrence_date"] == target2.isoformat())
    need(dt.datetime.fromisoformat(output["start_at"]) == dt.datetime.fromisoformat(began))
    need(dt.datetime.fromisoformat(output["end_at"]) == dt.datetime.fromisoformat(ended))
    need(not any(r for r in last if r["series_occurrence_date"] == cutoff2.isoformat()))
    need([r for r in last if r["series_occurrence_date"] < cutoff2.isoformat()] ==
         [r for r in initial2 if r["series_occurrence_date"] < cutoff2.isoformat()])
    verify_norecipients()
    print("PASS selected-date and cross-midnight UTC/Tokyo boundary through Next and SQL", flush=True)


if __name__ == "__main__":
    try:
        run()
    except Exception as exc:
        # Never print request headers, responses, auth payloads, playwright trace or SQL details.
        print("FAIL #116 stage=" + STAGE + " category=" + type(exc).__name__, file=sys.stderr)
        raise SystemExit(1)
