#!/usr/bin/env python3
"""Synthetic owner success/refusal only, against unchanged KoKo main and the new local FK guard."""
import copy, json, os, re, secrets, stat, time, uuid
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, ProxyHandler, build_opener

from playwright.sync_api import Error as PlaywrightError, TimeoutError as PlaywrightTimeout
from playwright.sync_api import expect, sync_playwright
from native_contract import native_psql

APP = "http://127.0.0.1:3210"
API = "http://127.0.0.1:54321"
MARKER = "koko-258-owner-ui-a6d27c68"
ANON = os.environ.get("KOKO_QA_ANON_KEY", "")
SERVICE = os.environ.get("KOKO_QA_SERVICE_KEY", "")
STAGE = "preflight"
TABLES = ("families", "family_members", "calendars", "calendar_members", "user_calendar_preferences",
          "events", "event_reminders", "recurrence_rules", "recurrence_series")
ERROR = "삭제에 실패했습니다. 다시 시도해주세요."

def require(ok):
    if not ok:
        raise RuntimeError("synthetic invariant failed")

def phase(name):
    global STAGE
    STAGE = name
    print("PHASE " + name, flush=True)

def sql(text):
    return native_psql(text + "\n", timeout=40)

def uid(x=None):
    u = str(uuid.uuid4() if x is None else uuid.UUID(x))
    require(x is None or u == x)
    return u

def quoted(s):
    return "'" + s.replace("'", "''") + "'"

def shown(v):
    return quoted(v) + "::uuid"

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

OPEN = build_opener(ProxyHandler({}), NoRedirect())

def api(path, *, data=None, token=None, service=False):
    require(path.startswith(("/auth/v1/admin/users", "/auth/v1/token?", "/rest/v1/events?")))
    require(not service or path == "/auth/v1/admin/users")
    headers = {"apikey": SERVICE if service else ANON, "Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    url = API + path
    try:
        with OPEN.open(Request(url, data=json.dumps(data).encode() if data is not None else None, headers=headers), timeout=15) as r:
            payload = r.read(1048577)
            require(r.geturl() == url and len(payload) <= 1048576)
            return r.status, json.loads(payload) if payload else None
    except HTTPError as e:
        return e.code, None

def actor(tag, family, role):
    require(role in ("admin", "member"))
    email = "qa258-" + tag + "-" + secrets.token_hex(6) + "@example.invalid"
    password = "Qa9!" + secrets.token_urlsafe(28)
    status, body = api("/auth/v1/admin/users", data={"email": email, "password": password, "email_confirm": True}, token=SERVICE, service=True)
    require(status in (200, 201) and isinstance(body, dict))
    user = uid(body["id"])
    sql("BEGIN; INSERT INTO public.allowed_emails(email,app_role) VALUES(" + quoted(email) + ",'member'); "
        "INSERT INTO public.family_members(family_id,user_id,display_name,role) VALUES(" +
        shown(family) + "," + shown(user) + "," + quoted("QA " + tag) + "," + quoted(role) + "); COMMIT;")
    status, session = api("/auth/v1/token?grant_type=password", data={"email": email, "password": password})
    require(status == 200 and session.get("access_token") and uid(session["user"]["id"]) == user)
    session.setdefault("expires_at", int(time.time()) + int(session["expires_in"]))
    return user, session

def make_family(name):
    identifier = uid()
    sql("INSERT INTO public.families(id,name) VALUES(" + shown(identifier) + "," + quoted(name) + ");")
    return identifier

def make_calendar(fam, owner, member, name, order):
    cid = uid()
    sql("BEGIN; INSERT INTO public.calendars(id,family_id,created_by,name,color,sort_order) VALUES(" +
        ",".join((shown(cid), shown(fam), shown(owner), quoted(name), "'#3b82f6'", str(order))) + "); "
        "INSERT INTO public.calendar_members(calendar_id,user_id,role) VALUES(" +
        shown(cid) + "," + shown(owner) + ",'owner'),(" + shown(cid) + "," + shown(member) + ",'member'); "
        "INSERT INTO public.user_calendar_preferences(calendar_id,user_id,last_label_color) VALUES(" +
        shown(cid) + "," + shown(owner) + ",'#3b82f6'),(" + shown(cid) + "," + shown(member) + ",'#3b82f6'); COMMIT;")
    return cid

def make_event(fam, owner, cid, title):
    eid = uid()
    sql("BEGIN; INSERT INTO public.events(id,family_id,created_by,calendar_id,title,start_at) VALUES(" +
        ",".join((shown(eid), shown(fam), shown(owner), shown(cid), quoted(title), "(CURRENT_DATE + 1) + time '10:00'")) +
        "); INSERT INTO public.event_reminders(event_id,remind_minutes_before) VALUES(" + shown(eid) + ",5); COMMIT;")
    return eid

def make_recurrence(fam, owner, cid):
    rid, sid = uid(), uid()
    sql("BEGIN; INSERT INTO public.recurrence_rules(id,freq,days_of_week) VALUES(" + shown(rid) + ",'weekly','{1}'); "
        "INSERT INTO public.recurrence_series(id,family_id,calendar_id,created_by,title,rule_id) VALUES(" +
        ",".join((shown(sid), shown(fam), shown(cid), shown(owner), "'Fixture protected recurrence'", shown(rid))) + "); COMMIT;")
    return rid, sid

def confirm_member(session, cid, eid):
    path = "/rest/v1/events?" + urlencode({"select":"id,calendar_id", "id":"eq." + eid})
    status, body = api(path, token=session["access_token"])
    require(status == 200 and body == [{"id":eid,"calendar_id":cid}])

def snapshot():
    columns = ",".join("'" + t + "', COALESCE((SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text) FROM public." + t + " t),'[]'::jsonb)" for t in TABLES)
    return json.loads(sql("SELECT jsonb_build_object(" + columns + ")::text;"))

def fks():
    return json.loads(sql(
        "SELECT jsonb_agg(jsonb_build_array(c.conrelid::regclass::text,c.conname::text,c.confdeltype::text,"
        " c.confupdtype::text,c.confmatchtype::text,c.condeferrable,c.convalidated) ORDER BY 1,c.conrelid::regclass::text,c.conname)::text "
        "FROM pg_catalog.pg_constraint c WHERE c.contype='f' AND c.confrelid='public.calendars'::regclass;"))

def shape(snapshot0, cid):
    out = copy.deepcopy(snapshot0)
    for t in ("calendars", "calendar_members", "user_calendar_preferences"):
        flag = "id" if t == "calendars" else "calendar_id"
        out[t] = [x for x in out[t] if x[flag] != cid]
    return out

def calendar_delete_request(req):
    u = urlsplit(req.url)
    return (req.method == "DELETE" and u.scheme == "http" and u.netloc == "127.0.0.1:54321"
            and u.path == "/rest/v1/calendars")

def expected_delete_request(req, cid):
    return calendar_delete_request(req) and parse_qs(urlsplit(req.url).query) == {"id":["eq." + cid]}

def ui_case(page, method, cid, label, fk=None):
    require(method in ("list", "press"))
    case = method + ("-protected" if fk else "-empty")
    def step(name):
        phase(case + "-" + name)

    step("snapshot-before")
    previous = snapshot()
    step("navigate")
    page.goto(APP + "/calendar", wait_until="domcontentloaded", timeout=25000)
    step("shell-ready")
    expect(page.get_by_test_id("tabs-shell")).to_be_visible(timeout=17000)
    if method == "list":
        step("open-list")
        opener = page.get_by_role("button", name="캘린더 리스트", exact=True)
        opener.click(timeout=12000)
        step("list-row-visible")
        listing = page.get_by_role("heading", name="캘린더 리스트", exact=True)
        row = listing.locator("xpath=../..").get_by_role("button").filter(has_text=label)
        expect(row).to_be_visible(timeout=8000)
        step("select-list-row")
        row.click()
        step("owner-detail-visible")
        panel = page.get_by_role("heading", name=label, exact=True)
        expect(panel).to_be_visible(timeout=5000)
        step("open-owner-confirm")
        page.get_by_role("button", name="캘린더 삭제", exact=True).click()
    else:
        step("press-chip-visible")
        chip = page.get_by_role("button", name=label, exact=True)
        expect(chip).to_be_visible(timeout=12000)
        step("press-chip-gesture")
        chip.click(delay=650)
        step("owner-edit-visible")
        panel = page.get_by_role("heading", name="캘린더 편집", exact=True)
        expect(panel).to_be_visible(timeout=6000)
        step("owner-edit-target")
        expect(page.get_by_placeholder("캘린더 이름")).to_have_value(label)
        step("open-owner-confirm")
        page.get_by_role("button", name="삭제", exact=True).click()

    step("confirm-visible")
    confirm = page.get_by_role("button", name="정말 삭제", exact=True)
    expect(confirm).to_be_visible(timeout=5000)
    deletes = [0, 0]  # All local calendar DELETE calls, matching fixture target; never store URLs.
    waiting_for_expected_request = True

    def observe_delete(req):
        if not calendar_delete_request(req):
            return
        deletes[0] += 1
        if expected_delete_request(req, cid):
            deletes[1] += 1
            if waiting_for_expected_request and deletes[1] == 1:
                step("target-delete-request-observed")

    page.on("request", observe_delete)
    try:
        step("confirm-click-or-request")
        with page.expect_response(lambda res: expected_delete_request(res.request, cid), timeout=12000) as got:
            confirm.click()
        res = got.value
        waiting_for_expected_request = False
        step("delete-response-status")
        require(res.status == (409 if fk else 204))

        if fk:
            step("delete-response-json")
            payload = res.json()
            require(isinstance(payload, dict))
            step("delete-response-code")
            require(payload.get("code") == "23503")
            step("delete-response-constraint")
            require(fk in str(payload.get("message", "")))
            step("protected-panel-remains")
            expect(panel).to_be_visible()
            step("protected-feedback-visible")
            expect(page.get_by_text(ERROR, exact=True)).to_be_visible(timeout=12000)
            step("protected-snapshot-identical")
            require(snapshot() == previous)
            step("protected-reload")
            page.reload(wait_until="domcontentloaded", timeout=25000)
            step("protected-chip-after-reload")
            expect(page.get_by_role("button", name=label, exact=True)).to_be_visible(timeout=12000)
        else:
            step("empty-owner-panel-closes")
            expect(panel).to_be_hidden(timeout=12000)
            if method == "list":
                step("empty-list-returns")
                expect(listing).to_be_visible(timeout=6000)
                step("empty-list-row-removed")
                expect(row).to_have_count(0)
            step("empty-snapshot-expected")
            require(snapshot() == shape(previous, cid))
            step("empty-reload")
            page.reload(wait_until="domcontentloaded", timeout=25000)
            step("empty-reloaded-shell")
            expect(page.get_by_test_id("tabs-shell")).to_be_visible(timeout=17000)
            step("empty-reloaded-calendar-ready")
            expect(page.get_by_role("button",name="캘린더 리스트",exact=True)).to_be_enabled(timeout=12000)
            step("empty-chip-absent-after-reload")
            expect(page.get_by_role("button",name=label,exact=True)).to_have_count(0)
        step("single-target-delete")
        require(deletes == [1, 1])
    finally:
        page.remove_listener("request", observe_delete)
    print("PASS " + case + " owner actual browser PostgREST + authoritative snapshots", flush=True)

def run():
    require(os.geteuid() != 0 and os.environ.get("KOKO_QA_SYNTHETIC_ONLY") == "1" and os.environ.get("KOKO_QA_NEXT_ATTESTED") == "1")
    require(os.environ.get("KOKO_QA_DB_MARKER") == MARKER and ANON and SERVICE and ANON != SERVICE)
    require(sql("SELECT current_database()='postgres' AND inet_server_addr()='127.0.0.1'::inet "
                "AND current_setting('server_version_num')::int BETWEEN 170000 AND 179999 "
                "AND (SELECT marker FROM koko_qa_control.singleton)=" + quoted(MARKER) +
                " AND (SELECT count(*) FROM auth.users)=0 AND (SELECT count(*) FROM public.push_subscriptions)=0;") == "t")
    fk_target = {"events_calendar_id_fkey", "recurrence_series_calendar_id_fkey"}
    after_forward = fks()
    require(len(after_forward)==4 and {x[1] for x in after_forward if x[2]=="a"} == fk_target)
    require({x[1] for x in after_forward if x[2]=="c"}=={"calendar_members_calendar_id_fkey","user_calendar_preferences_calendar_id_fkey"})
    phase("owner-and-member-synthetic-seeds")
    family, neighbor = make_family("QA family A"), make_family("QA family B")
    owner, ses = actor("owner", family, "admin")
    member, mem = actor("member", family, "member")
    other, _ = actor("neighbor", neighbor, "admin")
    other_member, _ = actor("neighbor-reader", neighbor, "member")
    list_full = make_calendar(family,owner,member,"QA List Event",0)
    long_full = make_calendar(family,owner,member,"QA Press Series",1)
    list_empty = make_calendar(family,owner,member,"QA List Empty",2)
    long_empty = make_calendar(family,owner,member,"QA Press Empty",3)
    neigh_cal = make_calendar(neighbor,other,other_member,"QA Neighbor",0)
    eid = make_event(family,owner,list_full,"Fixture protected event")
    make_event(neighbor,other,neigh_cal,"Fixture neighboring event")
    make_recurrence(family,owner,long_full)
    make_recurrence(neighbor,other,neigh_cal)
    confirm_member(mem,list_full,eid)
    print("PASS authorized ordinary family-member REST read with no privileged bearer", flush=True)
    phase("browser-local-socket-path-budget")
    private_tmp = Path(os.environ["KOKO_QA_PRIVATE_TMP"])
    require(private_tmp.is_absolute() and private_tmp.resolve(strict=True) == private_tmp)
    require(private_tmp == Path(__file__).resolve(strict=True).parent / "private-tmp")
    tmp_stat = private_tmp.stat(follow_symlinks=False)
    require(stat.S_ISDIR(tmp_stat.st_mode) and tmp_stat.st_uid == os.geteuid() and stat.S_IMODE(tmp_stat.st_mode) == 0o700)
    # Chromium 158 POSIX singleton path: TMPDIR + branded/unbranded six-byte name + /SingletonSocket.
    suffixes = ("com.google.Chrome.XXXXXX/SingletonSocket", "org.chromium.Chromium.XXXXXX/SingletonSocket")
    socket_budget = max(len(os.fsencode(private_tmp / suffix)) for suffix in suffixes)
    require(socket_budget <= 96)  # Keep margin below Linux's <108 byte check, regardless of branding.
    print("PASS browser private temp and singleton path byte bound", flush=True)
    phase("browser-managed-executable")
    chrome = next((p for p in (Path("/usr/bin/google-chrome"),Path("/usr/bin/chromium")) if p.is_file() and os.access(p,os.X_OK)),None)
    require(chrome is not None)
    phase("browser-driver-start")
    with sync_playwright() as pw:
        phase("browser-chromium-launch")
        browser = pw.chromium.launch(executable_path=str(chrome),headless=True,
            env={"PATH":"/usr/bin:/bin","HOME":os.environ["HOME"],"TMPDIR":str(private_tmp)},
            args=["--disable-background-networking","--no-proxy-server","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"])
        phase("browser-new-context")
        ctx = browser.new_context(viewport={"width":950,"height":820},locale="ko-KR",timezone_id="Asia/Tokyo",service_workers="block")
        try:
            phase("browser-install-local-origin-filter")
            ctx.route("**/*",lambda r:r.continue_() if r.request.url.startswith((APP+"/",API+"/")) else r.abort())
            phase("browser-install-owner-session-handoff")
            ctx.add_init_script("if (location.origin === " + json.dumps(APP) + ") {"
                "if (!localStorage.getItem('sb-127-auth-token')) localStorage.setItem('sb-127-auth-token'," +
                json.dumps(json.dumps(ses)) + ");}")
            phase("browser-create-first-page")
            page = ctx.new_page()
            phase("browser-ready-before-first-ui-case")
            ui_case(page, "list", list_full, "QA List Event", "events_calendar_id_fkey")
            ui_case(page, "press", long_full, "QA Press Series", "recurrence_series_calendar_id_fkey")
            ui_case(page, "list", list_empty, "QA List Empty")
            ui_case(page, "press", long_empty, "QA Press Empty")
        finally:
            ctx.close()
            browser.close()
    phase("ordinary-member-read-after-owner-cases")
    confirm_member(mem,list_full,eid)
    print("PASS normal member can still read protected data after all owner cases", flush=True)


if __name__ == "__main__":
    try:
        run()
    except (Exception, KeyboardInterrupt) as failure:
        # Only emit fixed categories, never raw exceptions, filesystem paths, browser command line,
        # requests, headers, auth data, selectors, and SQL.
        if isinstance(failure, PlaywrightTimeout):
            detail="browser-operation-timeout"
        elif isinstance(failure, PlaywrightError):
            detail="browser-local-socket-length" if STAGE=="browser-chromium-launch" and "Socket path too long" in str(failure) else "browser-driver-or-protocol"
        elif isinstance(failure, OSError):
            detail="filesystem-or-os"
        elif isinstance(failure, (AssertionError, RuntimeError)):
            detail="behavior-or-scope-witness"
        elif isinstance(failure, KeyboardInterrupt):
            detail="interrupted"
        else:
            detail="other"
        print("BLOCKED: #258 synthetic " + STAGE + " / " + detail, flush=True)
        raise SystemExit(42) from None
