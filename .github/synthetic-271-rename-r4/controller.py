#!/usr/bin/env python3
"""Synthetic ordinary KoKo R4 list renames only; no cutover or production resources."""
import copy, json, os, re, secrets, stat, time, uuid
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, ProxyHandler, build_opener

from playwright.sync_api import Error as PlaywrightError, TimeoutError as PlaywrightTimeout
from playwright.sync_api import expect, sync_playwright
from threading import Event, Thread
from native_contract import native_psql

APP = "http://127.0.0.1:3210"
API = "http://127.0.0.1:54321"
MARKER = "koko-271-rename-r4-a6d27c68"
ANON = os.environ.get("KOKO_QA_ANON_KEY", "")
SERVICE = os.environ.get("KOKO_QA_SERVICE_KEY", "")
STAGE = "preflight"
_STOP_HEARTBEAT = Event()

def require(ok):
    if not ok:
        raise RuntimeError("synthetic invariant failed")

def phase(name):
    global STAGE
    STAGE = name
    print("PHASE " + name, flush=True)

def heartbeat():
    while not _STOP_HEARTBEAT.wait(20):
        # PHASE values are fixed constants, never request bodies, selectors or credentials.
        print("HEARTBEAT #271 "+STAGE,flush=True)

def safe_class(exc):
    if isinstance(exc,PlaywrightTimeout): return "browser-operation-timeout"
    if isinstance(exc,PlaywrightError): return "browser-protocol-error"
    if isinstance(exc,HTTPError): return "loopback-request-error"
    if isinstance(exc,OSError): return "filesystem-or-os-error"
    if isinstance(exc,(AssertionError,RuntimeError)): return "behavior-or-scope-witness"
    return "other"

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
    require(path.startswith(("/auth/v1/admin/users", "/auth/v1/token?", "/rest/v1/shopping_lists?")))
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
    email = "qa271-" + tag + "-" + secrets.token_hex(6) + "@example.invalid"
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


def make_list(fam, owner, name, order):
    ident=uid()
    sql("INSERT INTO public.shopping_lists(id,family_id,created_by,name,type,sort_order) VALUES("+
        ",".join((shown(ident),shown(fam),shown(owner),quoted(name),"'strikethrough'",str(order)))+");")
    return ident

def authoritative(session, fam, target, name):
    status,value=api("/rest/v1/shopping_lists?"+urlencode({"select":"id,family_id,name","id":"eq."+target,"family_id":"eq."+fam}),token=session["access_token"])
    require(status==200 and value==[{"id":target,"family_id":fam,"name":name}])

def phase_count(log, expected):
    require(len(log)==expected)

def named(page, name):
    return page.get_by_role("button",name=name+" 리마인더 열기",exact=True)

def more(page,name):
    return page.get_by_role("button",name=name+" 더보기",exact=True)

def edit(page,name):
    more(page,name).click(timeout=8000)
    page.get_by_role("button",name="이름 수정",exact=True).click(timeout=8000)
    field=page.get_by_role("textbox",name="목록 이름 수정",exact=True)
    expect(field).to_be_focused()
    return field

def waitflag(page, fn):
    for _ in range(90):
        if fn(): return
        page.wait_for_timeout(100)
    raise RuntimeError("synthetic fixture did not reach expected phase")

def alive_ctx(browser,ses):
    ctx=browser.new_context(viewport={"width":980,"height":820},locale="ko-KR",timezone_id="Asia/Tokyo",service_workers="block")
    # This test deliberately excludes Realtime so each overlapping fetch is driven by a normal ACK.
    # Native Auth/PostgREST requests remain unchanged.
    ctx.route_web_socket("**/*",lambda ws: ws.close(code=1000,reason="outside fixture scope"))
    ctx.set_default_timeout(14000)
    ctx.set_default_navigation_timeout(18000)
    ctx.add_init_script("if (location.origin === "+json.dumps(APP)+") {"
        "if (!localStorage.getItem('sb-127-auth-token')) localStorage.setItem('sb-127-auth-token',"+
        json.dumps(json.dumps(ses))+");}")
    return ctx

def guarded_routes(ctx, family, allowed_ids):
    flags={"plan_get":[],"plan_patch":[],"patch":[],"receipts":[],"violation":False}
    def route_fn(route):
        try:
            req=route.request; u=urlsplit(req.url)
            origin=u.scheme+"://"+u.netloc
            if origin not in (APP,API):
                route.abort(); return
            if origin!=API or u.path!="/rest/v1/shopping_lists":
                # Smoke flow never requests unrelated mutations; block and count if it did.
                if origin==API and req.method not in ("GET","HEAD","OPTIONS") and not u.path.startswith("/auth/v1/"):
                    flags["violation"]=True; route.abort(); return
                route.continue_(); return
            q=parse_qs(u.query)
            if req.method=="GET" and q.get("family_id")==["eq."+family] and "shopping_items(" in q.get("select",[""])[0] and flags["plan_get"]:
                plan=flags["plan_get"].pop(0)
                response=route.fetch(timeout=10000,max_redirects=0,max_retries=0) if plan["kind"]=="snapshot" else None
                plan.update(route=route,response=response)
                if plan["kind"]=="http500":
                    route.fulfill(status=500,content_type="application/json",body='{"code":"QAOFFLINE","message":"synthetic failure"}',
                        headers={"access-control-allow-origin":APP,"cache-control":"no-store"})
                return
            if req.method=="PATCH":
                body=req.post_data_json; ident=q.get("id",[""])[0].removeprefix("eq.")
                require(ident in allowed_ids and q.get("id")==["eq."+ident] and q.get("family_id")==["eq."+family])
                require(q.get("select")==["id,family_id,name"] and isinstance(body,dict) and set(body)=={"name"})
                require(isinstance(body["name"],str) and body["name"].startswith("Rename QA "))
                flags["patch"].append((ident,body["name"]))
                print("WITNESS #271 scoped-browser-patch-observed-before-upstream",flush=True)
                response=route.fetch(timeout=10000,max_redirects=0,max_retries=0)
                require(response.status==200 and response.json()==[{"id":ident,"family_id":family,"name":body["name"]}])
                flags["receipts"].append((ident,body["name"]))
                print("WITNESS #271 stock-postgrest-update-200-exact-representation",flush=True)
                if flags["plan_patch"]:
                    held=flags["plan_patch"].pop(0)
                    held.update(route=route,response=response)
                else: route.fulfill(response=response)
                return
            require(req.method in ("GET","HEAD","OPTIONS"))
            route.continue_()
        except Exception:
            flags["violation"]=True
            try: route.abort()
            except Exception: pass
    ctx.route("**/*",route_fn)
    return flags

def pass_held(plan):
    plan["route"].fulfill(response=plan["response"])

def deny_plain_403(plan):
    plan["route"].fulfill(status=403,content_type="text/plain",body="synthetic connection refused read",
        headers={"access-control-allow-origin":APP,"cache-control":"no-store"})

def check_permitted_shell(page,first,second,role):
    require(role in ("qa-owner","qa-member"))
    phase(role+"-before-goto")
    result=page.goto(APP+"/calendar?tab=reminders",wait_until="domcontentloaded",timeout=18000)
    phase(role+"-domcontentloaded-before-checks")
    require(result is not None and result.status==200)
    observed=urlsplit(page.url)
    # Never print any auth/navigation value; classification is fixed.
    if observed.path!="/calendar":
        print("WITNESS #271 page-not-on-app-route",flush=True)
    require(observed.scheme=="http" and observed.netloc=="127.0.0.1:3210" and observed.path=="/calendar")
    phase(role+"-waiting-target-card")
    expect(named(page,first)).to_be_visible(timeout=14000)
    phase(role+"-waiting-neighbor-card")
    expect(named(page,second)).to_be_visible(timeout=8000)
    page.wait_for_timeout(400)
    phase(role+"-both-cards-visible")

def run():
    require(os.environ.get("KOKO_QA_DB_MARKER")==MARKER and os.environ.get("KOKO_QA_NEXT_ATTESTED")=="1")
    require(24<len(ANON)<6000 and 24<len(SERVICE)<6000 and ANON!=SERVICE)
    require(sql("SELECT marker FROM koko_qa_control.singleton;")==MARKER)
    require(sql("SELECT count(*) FROM public.shopping_lists;")=="0")
    family=make_family("Rename QA disposable family")
    owner,osess=actor("owner",family,"admin")
    _,msess=actor("member",family,"member")
    first="Rename QA original target"; second="Rename QA neighbor"
    t, n=make_list(family,owner,first,0),make_list(family,owner,second,1)
    authoritative(osess,family,t,first); authoritative(msess,family,t,first)
    print("PASS synthetic owner and family member real Data API reads",flush=True)
    phase("browser-local-socket-path-budget")
    tmp=Path(os.environ["KOKO_QA_PRIVATE_TMP"])
    require(tmp.is_absolute() and tmp.resolve(strict=True)==tmp and tmp==Path(__file__).resolve().parent/"private-tmp")
    st=tmp.stat(follow_symlinks=False)
    require(stat.S_ISDIR(st.st_mode) and st.st_uid==os.geteuid() and stat.S_IMODE(st.st_mode)==0o700)
    require(max(len(os.fsencode(tmp/s)) for s in ("com.google.Chrome.XXXXXX/SingletonSocket","org.chromium.Chromium.XXXXXX/SingletonSocket"))<=96)
    chrome=next((p for p in (Path("/usr/bin/google-chrome"),Path("/usr/bin/chromium")) if p.is_file() and os.access(p,os.X_OK)),None)
    require(chrome is not None)
    phase("browser-driver-start")
    with sync_playwright() as pw:
        phase("browser-chromium-launch")
        browser=pw.chromium.launch(executable_path=str(chrome),headless=True,
            env={"PATH":"/usr/bin:/bin","HOME":os.environ["HOME"],"TMPDIR":str(tmp)},
            args=["--disable-background-networking","--no-proxy-server","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"])
        a,b=alive_ctx(browser,osess),alive_ctx(browser,msess)
        try:
            # Every flow uses the ordinary app card UI and stock authorized login session. No alternate APIs for writes.
            af,bf=guarded_routes(a,family,{t,n}),guarded_routes(b,family,{t,n})
            ap,bp=a.new_page(),b.new_page()
            phase("native-both-authorized-tabs")
            check_permitted_shell(ap,first,second,"qa-owner")
            check_permitted_shell(bp,first,second,"qa-member")
            phase("qa-owner-before-menu-open")
            field=edit(ap,first)
            phase("qa-owner-editor-focused-before-submit")
            stage="Rename QA saved exact"
            field.fill("  "+stage+"  ",timeout=6000)
            field.press("Enter",timeout=6000)
            phase("qa-owner-after-submit-waiting-ui-receipt")
            expect(named(ap,stage)).to_be_enabled(timeout=10000)
            expect(more(ap,stage)).to_be_focused(timeout=6000)
            phase("qa-owner-first-receipt-ui-and-focus")
            phase_count(af["patch"],1); require(af["receipts"]==[(t,stage)])
            phase("qa-owner-first-independent-member-readback")
            authoritative(osess,family,t,stage); authoritative(msess,family,t,stage)
            phase("qa-member-first-browser-reload")
            bp.reload(wait_until="domcontentloaded",timeout=25000)
            expect(named(bp,stage)).to_be_visible(timeout=15000)
            authoritative(msess,family,n,second)
            member_second="Rename QA neighbor by ordinary member"
            peer=edit(bp,second); peer.fill(member_second); peer.press("Enter")
            expect(named(bp,member_second)).to_be_enabled(timeout=10000)
            require(bf["receipts"]==[(n,member_second)])
            authoritative(osess,family,n,member_second)
            ap.reload(wait_until="domcontentloaded",timeout=25000)
            expect(named(ap,stage)).to_be_enabled(timeout=12000)
            expect(named(ap,member_second)).to_be_enabled(timeout=12000)
            second=member_second
            print("PASS real Chromium ordinary owner and member edits, separate scoped stock UPDATE representations and peer reloads",flush=True)
            phase("native-optional-offline-after-ack-and-outside-focus")
            held_ack={}
            followup={"kind":"http500"}
            af["plan_patch"].append(held_ack); af["plan_get"].append(followup)
            field=edit(ap,stage)
            stage2="Rename QA confirmed across transport error"
            field.fill(stage2); field.press("Enter")
            waitflag(ap,lambda:"route" in held_ack)
            other=more(ap,second); other.focus()
            before_focus=ap.evaluate("document.activeElement.getAttribute('aria-label')")
            require(before_focus==second+" 더보기")
            pass_held(held_ack)
            waitflag(ap,lambda:"route" in followup)
            expect(named(ap,stage2)).to_be_enabled(timeout=12000); expect(other).to_be_focused(timeout=5000)
            authoritative(osess,family,t,stage2); phase_count(af["patch"],2)
            print("PASS normal follow-up 500 retains confirmed title and does not steal native focus or replay",flush=True)
            phase("native-ack-triggered-stale-get-and-exact-return")
            # A normal independent neighbor edit in the same view triggers an optional GET without any broker.
            old={"kind":"snapshot"}; af["plan_get"].append(old)
            second2="Rename QA peer neighbor"
            neighbor=edit(ap,second); neighbor.fill(second2); neighbor.press("Enter")
            expect(named(ap,second2)).to_be_enabled(timeout=10000)
            waitflag(ap,lambda:"route" in old)
            require(old["response"].status==200 and any(x.get("id")==t and x.get("name")==stage2 for x in old["response"].json()))
            fresh={"kind":"snapshot"}; af["plan_get"].append(fresh)
            stage3="Rename QA newer than held get"
            field=edit(ap,stage2); field.fill(stage3); field.press("Enter")
            expect(named(ap,stage3)).to_be_enabled(timeout=10000)
            waitflag(ap,lambda:"route" in fresh)
            require(fresh["response"].status==200 and any(x.get("id")==t and x.get("name")==stage3 for x in fresh["response"].json()))
            with ap.expect_response(lambda r:r.request.method=="GET" and r.request.url==old["route"].request.url,timeout=12000):
                pass_held(old)
            ap.wait_for_timeout(250)
            expect(named(ap,stage3)).to_be_enabled(timeout=5000)
            with ap.expect_response(lambda r:r.request.method=="GET" and r.request.url==fresh["route"].request.url,timeout=12000):
                pass_held(fresh)
            expect(named(ap,stage3)).to_be_enabled(timeout=6000)
            expect(named(ap,second2)).to_be_enabled(timeout=6000)
            authoritative(msess,family,t,stage3); phase_count(af["patch"],4); phase_count(bf["patch"],1)
            print("PASS genuine older held GET cannot override newer acknowledged rename",flush=True)
            phase("native-synthetic-read-denial-before-late-real-ack")
            bad={"kind":"blocked"}; af["plan_get"].append(bad)
            second3="Rename QA peer trigger"
            neighbor=edit(ap,second2); neighbor.fill(second3); neighbor.press("Enter")
            expect(named(ap,second3)).to_be_enabled(timeout=10000)
            waitflag(ap,lambda:"route" in bad)
            late_patch={}; af["plan_patch"].append(late_patch)
            field=edit(ap,stage3); stage4="Rename QA late accepted server receipt"
            field.fill(stage4); field.press("Enter")
            waitflag(ap,lambda:"route" in late_patch)
            # Keep the denied response synthetic and distinguish it from the already committed normal stock write.
            deny_plain_403(bad)
            expect(ap.get_by_text("목록을 불러오지 못했어요",exact=True)).to_be_visible(timeout=10000)
            expect(ap.get_by_role("textbox",name="목록 이름 수정",exact=True)).to_have_count(0)
            pass_held(late_patch)
            ap.wait_for_timeout(250)
            expect(ap.get_by_text("목록을 불러오지 못했어요",exact=True)).to_be_visible()
            authoritative(osess,family,t,stage4)
            ap.get_by_role("button",name="다시 시도",exact=True).click()
            expect(named(ap,stage4)).to_be_enabled(timeout=10000)
            expect(named(ap,second3)).to_be_enabled(timeout=10000)
            expect(ap.get_by_role("textbox",name="목록 이름 수정",exact=True)).to_have_count(0)
            print("PASS synthetic plain read denial and late actual ACK; only authorized GET recovers",flush=True)
            phase("native-unknown-response-keeps-draft-no-replay")
            unknown={}; af["plan_patch"].append(unknown)
            stage5="Rename QA committed with unknown receipt"
            raw="  "+stage5+"  "
            field=edit(ap,stage4); field.fill(raw); field.press("Enter")
            waitflag(ap,lambda:"route" in unknown)
            # Stock DB committed; only the browser receipt is intentionally lost in the disposable test.
            unknown["route"].abort("failed")
            expect(ap.get_by_text("저장 여부를 확인할 수 없어요. 입력한 이름을 복사할 수 있어요.",exact=True)).to_be_visible(timeout=10000)
            expect(field).to_have_value(raw)
            require(field.evaluate("(node) => node.readOnly"))
            close=ap.get_by_role("button",name="편집 닫기",exact=True)
            close.focus(); close.press("Enter")
            expect(field).to_have_count(0)
            expect(more(ap,stage4)).to_be_focused()
            more(ap,stage4).click()
            ap.get_by_role("button",name="이전 이름 입력 보기",exact=True).click()
            expect(field).to_have_value(raw); require(field.evaluate("(node) => node.readOnly"))
            field.press("Enter")
            ap.wait_for_timeout(250)
            phase_count(af["patch"],7); phase_count(bf["patch"],1)
            authoritative(osess,family,t,stage5)
            ap.reload(wait_until="domcontentloaded",timeout=25000)
            expect(named(ap,stage5)).to_be_enabled(timeout=12000)
            expect(field).to_have_count(0)
            print("PASS unconfirmed real PATCH receipt preserves typed spaces, keyboard close/focus and read-only reopen; reload uses DB",flush=True)
            for f in (af,bf):
                require(not f["violation"] and not f["plan_get"] and not f["plan_patch"] and f["patch"]==f["receipts"])
            print("PASS exact eight native PATCH requests, no browser resend",flush=True)
        except (Exception,KeyboardInterrupt) as err:
            print("PRE_CLEANUP_FAILURE #271 "+STAGE+" / "+safe_class(err),flush=True)
            raise
        finally:
            phase("cleanup-before-owner-context-close")
            a.close()
            phase("cleanup-before-member-context-close")
            b.close()
            phase("cleanup-before-browser-close")
            browser.close()
            phase("cleanup-browser-and-contexts-closed")
    phase("final-independent-readback")
    authoritative(osess,family,t,stage5); authoritative(msess,family,n,second3)
    require(sql("SELECT count(*) FROM public.shopping_lists;")=="2")
    print("PASS native app/database readback and neighbor exactly two disposable lists",flush=True)

if __name__=="__main__":
    Thread(target=heartbeat,daemon=True).start()
    try:
        run()
    except (Exception,KeyboardInterrupt) as failure:
        print("BLOCKED: #271 synthetic "+STAGE+" / "+safe_class(failure),flush=True)
        raise SystemExit(42) from None
    finally:
        _STOP_HEARTBEAT.set()
