#!/usr/bin/env python3
"""Bounded browser witness: one ordinary synthetic name save, plus a pre-forward transport failure."""
import copy, ipaddress, json, os, re, secrets, stat, subprocess, time, uuid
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
SUCCESS_NAME = "Rename QA confirmed name"
FAILED_NAME = "Rename QA retained draft"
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


def snapshot_lists():
    # A separate PostgreSQL session, fixed read-only statement. The whole fixture table has one row.
    value = json.loads(sql("BEGIN READ ONLY; SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.id),'[]'::jsonb) FROM public.shopping_lists t; COMMIT;"))
    require(isinstance(value, list) and len(value) == 1 and isinstance(value[0], dict))
    return value[0]


def scoped_rename_patch(raw, method, headers, body, resource_type, access_token, family, target, name):
    try:
        u = urlsplit(raw)
        if (method != "PATCH" or u.scheme != "http" or u.netloc != "127.0.0.1:54321"
            or u.path != "/rest/v1/shopping_lists" or u.fragment
            or u.username is not None or u.password is not None or resource_type not in ("fetch", "xhr")
            or headers.get("authorization") != "Bearer " + access_token
            or headers.get("apikey") != ANON or headers.get("content-profile") != "public"
            or headers.get("content-type") != "application/json"
            or headers.get("prefer") != "return=representation"
            or not isinstance(body, str) or not 1 <= len(body) <= 256):
            return False
        pairs = json.loads(body, object_pairs_hook=lambda entries: entries)
        return (parse_qs(u.query, keep_blank_values=True, strict_parsing=True, max_num_fields=3)
            == {"id": ["eq." + target], "family_id": ["eq." + family], "select": ["id,family_id,name"]}
            and pairs == [("name", name)])
    except (ValueError, TypeError, AttributeError, RecursionError):
        return False


def exact_incidental_realtime_http(raw,method,headers,body,resource_type,access_token,family):
    # The frozen SDK may try HTTP during WS teardown/reconnect after a confirmed name save.
    # Recognize this one synthetic empty notification only so we can abort it without claiming an app failure.
    try:
        u=urlsplit(raw)
        if (method!="POST" or u.scheme!="http" or u.netloc!="127.0.0.1:54321"
            or u.path!="/realtime/v1/api/broadcast" or u.fragment or u.username is not None or u.password is not None
            or resource_type not in ("fetch","xhr") or headers.get("authorization")!="Bearer "+access_token
            or headers.get("apikey")!=ANON or headers.get("content-type")!="application/json"
            or not isinstance(body,str) or not 1<=len(body)<=512):
            return False
        query=parse_qs(u.query,keep_blank_values=True,strict_parsing=True,max_num_fields=2)
        if query and (set(query)!={"apikey","vsn"} or query["apikey"]!=[ANON]
            or query["vsn"] not in (["1.0.0"],["2.0.0"])):
            return False
        # The object-pairs form rejects duplicate keys and prevents accepting any extra message.
        fields=json.loads(body,object_pairs_hook=lambda entries: entries)
        if (not isinstance(fields,list) or len(fields)!=1 or not isinstance(fields[0],tuple)
            or fields[0][0]!="messages" or not isinstance(fields[0][1],list) or len(fields[0][1])!=1):
            return False
        message=fields[0][1][0]
        return (isinstance(message,list) and len(message)==4 and all(isinstance(p,tuple) for p in message)
            and dict(message)=={"topic":"family_lists_"+family,"event":"refresh","payload":[],"private":False}
            and dict(message).get("private") is False
            and json.loads(body)["messages"][0]["payload"]=={})
    except (ValueError,TypeError,IndexError,KeyError,AttributeError,RecursionError):
        return False


def is_stock_ws(raw):
    try:
        u=urlsplit(raw)
        return (u.scheme=="ws" and u.netloc=="127.0.0.1:54321" and u.path=="/realtime/v1/websocket"
                and u.username is None and u.password is None and not u.fragment)
    except (ValueError,TypeError):
        return False

def is_stock_browser_http(raw,method):
    try:
        u=urlsplit(raw)
        allowed={"127.0.0.1:3210","127.0.0.1:54321"}
        if u.scheme!="http" or u.netloc not in allowed or u.fragment or u.username is not None or u.password is not None:
            return False
        # HTTP methods which can write do not pass this general rule.
        return method in ("GET","HEAD","OPTIONS")
    except (ValueError,TypeError):
        return False

def is_authenticated_family_bootstrap(raw,method,headers,body,resource_type,access_token):
    try:
        u=urlsplit(raw)
        # Frozen app route uses POST as transport for a read-only lookup. No other POST is admitted.
        return (method=="POST" and u.scheme=="http" and u.netloc=="127.0.0.1:3210"
            and u.path=="/api/family/me" and not u.query and not u.fragment
            and u.username is None and u.password is None
            and resource_type in ("fetch","xhr") and body in (None,"")
            and headers.get("authorization")=="Bearer "+access_token
            and headers.get("content-type")=="application/json")
    except (ValueError,TypeError,AttributeError):
        return False

def declared_font_asset(raw,method):
    try:
        u=urlsplit(raw)
        return (method=="GET" and u.scheme=="https" and u.netloc=="cdn.jsdelivr.net" and not u.query and not u.fragment and u.path in {
            "/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css",
            "/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard-jp.min.css"})
    except (ValueError,TypeError):
        return False

def loopback_limits():
    ip=next((p for p in ("/usr/sbin/ip","/usr/bin/ip") if Path(p).is_file() and os.access(p,os.X_OK)),None)
    require(ip is not None)
    def get(*arg):
        row=subprocess.run([ip,"-json",*arg],text=True,capture_output=True,timeout=4,check=True,
            env={"PATH":"/usr/sbin:/usr/bin:/bin","LC_ALL":"C"})
        require(0<len(row.stdout)<=32768)
        return json.loads(row.stdout)
    links=get("address","show")
    require(isinstance(links,list) and len(links)==1)
    lo=links[0]
    require(lo["ifname"]=="lo" and lo["link_type"]=="loopback" and {"UP","LOOPBACK"}<=set(lo["flags"]))
    addresses=lo["addr_info"]
    require(addresses and all(ipaddress.ip_address(x["local"]).is_loopback for x in addresses))
    require(any(x["local"]=="127.0.0.1" for x in addresses))
    for flag in ("-4","-6"):
        routes=get(flag,"route","show","table","all")
        require(isinstance(routes,list) and all(r.get("dev")=="lo" and "gateway" not in r and
            r.get("dst") not in ("default",None) and ipaddress.ip_network(r["dst"],strict=False).network_address.is_loopback
            for r in routes))
    print("PASS #271 browser process namespace exclusively loopback, no external interface or route",flush=True)

def access_log(ctx,family,access_token,target,writable):
    results={"blocked_http":0,"blocked_ws":0,"ws_queued":0,"list_get_ok":0,"http_mutation_attempt":0,
             "family_bootstrap_allowed":0,"family_bootstrap_ok":0,"rename_forwarded":0,"rename_aborted":0,
             "rename_gate":"closed","realtime_http_aborted":0}
    def http_guard(route):
        request=route.request
        if request.method not in ("GET","HEAD","OPTIONS"):
            if is_authenticated_family_bootstrap(request.url,request.method,request.headers,
                    request.post_data,request.resource_type,access_token):
                results["family_bootstrap_allowed"]+=1
                print("WITNESS READ-ONLY exact local family bootstrap read admitted",flush=True)
                route.continue_()
                return
            gate = results["rename_gate"]
            wanted_name = {"success":SUCCESS_NAME, "failure":FAILED_NAME}.get(gate)
            if (writable and wanted_name is not None
                and scoped_rename_patch(request.url,request.method,request.headers,request.post_data,
                                        request.resource_type,access_token,family,target,wanted_name)):
                results["rename_gate"]="closed"  # One-shot: a duplicate or late PATCH is denied.
                if gate=="success":
                    results["rename_forwarded"]+=1
                    print("WITNESS #271 one exact synthetic owner name PATCH forwarded",flush=True)
                    route.continue_()
                else:
                    results["rename_aborted"]+=1
                    print("WITNESS #271 expected transport failure aborted before upstream",flush=True)
                    route.abort()
                return
            if (writable and results["rename_forwarded"]==1 and results["realtime_http_aborted"]==0
                and exact_incidental_realtime_http(request.url,request.method,request.headers,request.post_data,
                                                  request.resource_type,access_token,family)):
                results["realtime_http_aborted"]+=1
                print("WITNESS #271 optional background HTTP notification kept off-wire",flush=True)
                route.abort()
                return
            results["http_mutation_attempt"]+=1
        if not is_stock_browser_http(request.url,request.method):
            if not declared_font_asset(request.url,request.method):
                results["blocked_http"]+=1
                print("WITNESS #271 all out-of-scope HTTP denied",flush=True)
            # Exact public baseline CDN font styles are ordinary blocked noise, never fetched/faked.
            route.abort()
            return
        route.continue_()
    def socket_guard(ws):
        if not is_stock_ws(ws.url):
            results["blocked_ws"]+=1
            # A matching Playwright WebSocket handler does not make a network connection
            # unless connect_to_server() is called. No close-page RPC from this callback.
            # No mock frames are sent. Outstanding routes are closed with the context.
            print("WITNESS #271 all out-of-scope WebSocket upstream denied",flush=True)
            return
        results["ws_queued"]+=1
        print("WITNESS #271 allowed stock Realtime forwarding queued",flush=True)
        ws.connect_to_server()  # No wait on closePage or a frame evaluation response.
    def got(response):
        try:
            req=response.request; p=urlsplit(response.url)
            if (req.method=="POST" and p.scheme=="http" and p.netloc=="127.0.0.1:3210"
                and p.path=="/api/family/me" and not p.query and not p.fragment and response.status==200):
                results["family_bootstrap_ok"]+=1
                print("WITNESS READ-ONLY local family bootstrap 200",flush=True)
            if (req.method=="GET" and p.scheme=="http" and p.netloc=="127.0.0.1:54321"
                and p.path=="/rest/v1/shopping_lists" and response.status==200 and
                parse_qs(p.query).get("family_id")==["eq."+family]):
                results["list_get_ok"]+=1
                print("WITNESS READ-ONLY browser shopping-lists GET 200",flush=True)
        except (ValueError,TypeError,PlaywrightError): pass
    ctx.route("**/*",http_guard)
    ctx.route_web_socket("**/*",socket_guard)
    ctx.on("response",got)
    return results

def open_editor(page, saved_name, value):
    page.get_by_role("button",name=saved_name+" 더보기",exact=True).click()
    menu = page.get_by_role("group",name=saved_name+" 목록 관리",exact=True)
    menu.get_by_role("button",name="이름 수정",exact=True).click()
    field = page.get_by_role("textbox",name="목록 이름 수정",exact=True)
    expect(field).to_be_visible()
    expect(field).to_have_value(saved_name)
    field.fill(value)
    expect(field).to_have_value(value)
    return field


def exercise_owner_names(page,results,session,family,target,initial,original):
    def matches(request,name):
        return scoped_rename_patch(request.url,request.method,request.headers,request.post_data,
                                   request.resource_type,session["access_token"],family,target,name)
    phase("owner-name-normal-edit")
    editor = open_editor(page,original,SUCCESS_NAME)
    results["rename_gate"]="success"
    with page.expect_response(lambda res: matches(res.request,SUCCESS_NAME),timeout=12000) as acknowledged:
        editor.press("Enter")
    response = acknowledged.value
    require(response.status == 200 and response.request.redirected_from is None)
    require(response.json() == [{"id":target,"family_id":family,"name":SUCCESS_NAME}])
    expect(editor).to_have_count(0)
    expect(page.get_by_role("button",name=SUCCESS_NAME+" 리마인더 열기",exact=True)).to_be_visible()
    require(results["rename_forwarded"]==1 and results["rename_aborted"]==0)
    phase("OWNER_ONE_NAME_PATCH_ACK_ONE_ROW_OK")
    saved = snapshot_lists()
    # Stock updated_at may advance as a side effect of a successful normal update only.
    require({k:v for k,v in saved.items() if k != "updated_at"}
            == {k:v for k,v in {**initial,"name":SUCCESS_NAME}.items() if k != "updated_at"})
    authoritative(session,family,target,SUCCESS_NAME)
    phase("OWNER_NAME_POSTGRES_READBACK_AND_AUTHENTICATED_GET_OK")

    # Verify a genuinely new browser read after a full reload, not only the local rendered name.
    phase("owner-name-reload")
    prior_gets = results["list_get_ok"]
    nav = page.reload(wait_until="domcontentloaded",timeout=15000)
    require(nav is not None and nav.status==200)
    expect(page.get_by_test_id("tabs-shell")).to_be_visible(timeout=10000)
    page.get_by_role("button",name="리마인더",exact=True).click(timeout=9000)
    expect(page.get_by_role("button",name=SUCCESS_NAME+" 리마인더 열기",exact=True)).to_be_visible(timeout=13000)
    require(results["list_get_ok"] > prior_gets and results["rename_forwarded"]==1)
    phase("OWNER_RELOADED_CARD_CONFIRMED_BY_FRESH_STOCK_GET")

    # A separate ordinary action with a deterministic pre-wire failure. The product correctly
    # treats any transport failure as unconfirmed; the controller knows only this case was blocked.
    phase("owner-name-negative-edit")
    editor = open_editor(page,SUCCESS_NAME,FAILED_NAME)
    results["rename_gate"]="failure"
    with page.expect_event("requestfailed",predicate=lambda req: matches(req,FAILED_NAME),timeout=12000):
        editor.press("Enter")
    expect(page.get_by_text("저장 여부를 확인할 수 없어요. 입력한 이름을 복사할 수 있어요.",exact=True)).to_be_visible()
    expect(editor).to_have_value(FAILED_NAME)
    expect(editor).not_to_be_editable()
    # A second Enter in the completed failure state is not permitted to resend anything.
    editor.press("Enter")
    expect(editor).to_have_value(FAILED_NAME)
    require(snapshot_lists()==saved)
    authoritative(session,family,target,SUCCESS_NAME)
    require(results["rename_forwarded"]==1 and results["rename_aborted"]==1 and results["rename_gate"]=="closed")
    phase("OWNER_PREWIRE_FAILURE_DRAFT_RETAINED_NO_RESEND_DB_UNCHANGED")
    return saved


def witness_actor(browser,session,family,target,name,tag,initial):
    require(tag in ("owner","member"))
    ctx=browser.new_context(viewport={"width":393,"height":740},locale="ko-KR",timezone_id="Asia/Tokyo",service_workers="block")
    ctx.set_default_timeout(9000); ctx.set_default_navigation_timeout(15000)
    access_token=session.get("access_token")
    require(isinstance(access_token,str) and 24<len(access_token)<6000 and access_token!=SERVICE)
    # Outside the SDK refresh window over the remaining bounded synthetic run.
    require(isinstance(session.get("expires_at"),int) and session["expires_at"]-int(time.time())>=300)
    results=access_log(ctx,family,access_token,target,tag=="owner")
    ctx.add_init_script("if (location.origin === "+json.dumps(APP)+") {"
        "if (!localStorage.getItem('sb-127-auth-token')) localStorage.setItem('sb-127-auth-token',"+
        json.dumps(json.dumps(session))+");}")
    try:
        page=ctx.new_page()
        phase(tag+"-default-calendar-goto")
        nav=page.goto(APP+"/calendar",wait_until="domcontentloaded",timeout=15000)
        require(nav is not None and nav.status==200)
        phase(tag+"-default-calendar-domcontentloaded")
        expect(page.get_by_test_id("tabs-shell")).to_be_visible(timeout=10000)
        require(results["family_bootstrap_allowed"]>=1 and results["family_bootstrap_ok"]>=1)
        phase(tag+"-authorized-shell-visible-after-read-only-bootstrap")
        page.get_by_role("button",name="리마인더",exact=True).click(timeout=9000)
        phase(tag+"-reminders-tab-activated")
        expect(page.get_by_role("button",name=name+" 리마인더 열기",exact=True)).to_be_visible(timeout=13000)
        phase(tag+"-real-reminder-card-visible")
        require(results["list_get_ok"]>=1 and results["blocked_http"]==0 and results["blocked_ws"]==0 and results["http_mutation_attempt"]==0)
        print("PASS #271 "+tag+" original app card and scoped Data API read",flush=True)
        saved = exercise_owner_names(page,results,session,family,target,initial,name) if tag=="owner" else initial
        # Disarm before closing the page; check again after outstanding cleanup events settle.
        results["rename_gate"]="closed"
        require(results["rename_forwarded"]==(1 if tag=="owner" else 0))
        require(results["rename_aborted"]==(1 if tag=="owner" else 0))
    except (Exception,KeyboardInterrupt) as err:
        print("PRE_CLEANUP_FAILURE #271 "+STAGE+" / "+safe_class(err),flush=True)
        raise
    finally:
        phase(tag+"-cleanup-context")
        ctx.close()
    require(results["blocked_http"]==0 and results["blocked_ws"]==0 and results["http_mutation_attempt"]==0)
    return saved

def run():
    require(os.environ.get("KOKO_QA_DB_MARKER")==MARKER and os.environ.get("KOKO_QA_NEXT_ATTESTED")=="1")
    require(24<len(ANON)<6000 and 24<len(SERVICE)<6000 and ANON!=SERVICE)
    require(sql("SELECT marker FROM koko_qa_control.singleton;")==MARKER)
    require(sql("SELECT count(*) FROM public.shopping_lists;")=="0")
    phase("verify-loopback-only-before-synthetic-fixture")
    loopback_limits()
    family=make_family("Rename QA disposable readiness family")
    own,a=actor("owner",family,"admin")
    _,b=actor("member",family,"member")
    name="Rename QA boot witness"
    item=make_list(family,own,name,0)
    authoritative(a,family,item,name); authoritative(b,family,item,name)
    initial=snapshot_lists()
    require(initial.get("id")==item and initial.get("family_id")==family and initial.get("name")==name)
    phase("browser-local-socket-path-budget")
    tmp=Path(os.environ["KOKO_QA_PRIVATE_TMP"])
    require(tmp.is_absolute() and tmp.resolve(strict=True)==tmp and tmp==Path(__file__).resolve().parent/"private-tmp")
    st=tmp.stat(follow_symlinks=False)
    require(stat.S_ISDIR(st.st_mode) and st.st_uid==os.geteuid() and stat.S_IMODE(st.st_mode)==0o700)
    require(max(len(os.fsencode(tmp/s)) for s in ("com.google.Chrome.XXXXXX/SingletonSocket","org.chromium.Chromium.XXXXXX/SingletonSocket"))<=96)
    chrome=next((p for p in (Path("/usr/bin/google-chrome"),Path("/usr/bin/chromium")) if p.is_file() and os.access(p,os.X_OK)),None)
    require(chrome is not None)
    with sync_playwright() as pw:
        phase("browser-driver-launch")
        browser=pw.chromium.launch(executable_path=str(chrome),headless=True,
            env={"PATH":"/usr/bin:/bin","HOME":os.environ["HOME"],"TMPDIR":str(tmp)},
            args=["--disable-background-networking","--no-proxy-server","--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"])
        try:
            require(witness_actor(browser,b,family,item,name,"member",initial)==initial)
            require(snapshot_lists()==initial)
            saved=witness_actor(browser,a,family,item,name,"owner",initial)
        finally:
            phase("browser-driver-close")
            browser.close()
    authoritative(a,family,item,SUCCESS_NAME); authoritative(b,family,item,SUCCESS_NAME)
    require(snapshot_lists()==saved)
    phase("verify-loopback-only-after-both-contexts")
    loopback_limits()
    phase("OWNER_EXACT_NORMAL_NAME_SAVE_MEMBER_READ_FAILURE_DRAFT_SCOPE_PASS")

if __name__=="__main__":
    Thread(target=heartbeat,daemon=True).start()
    try:
        run()
    except (Exception,KeyboardInterrupt) as failure:
        print("BLOCKED: #271 synthetic name save "+STAGE+" / "+safe_class(failure),flush=True)
        raise SystemExit(42) from None
    finally:
        _STOP_HEARTBEAT.set()
