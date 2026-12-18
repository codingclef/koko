#!/usr/bin/env python3
"""Full-app isolated Chromium smoke. Run after isolated Next build/start."""
import json
import os
import re
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

APP = "http://127.0.0.1:3210"
SUPA = "http://127.0.0.1:43990"
JST = timezone(timedelta(hours=9))
NOW = datetime(2026, 8, 5, 9, 30, tzinfo=JST)
USER = "00000000-0000-4000-a000-000000000001"
FAMILY = "00000000-0000-4000-a000-000000000002"
CAL = "00000000-0000-4000-a000-000000000003"
COMMON = dict(created_by=USER, family_id=FAMILY,
              created_at=NOW.isoformat(), updated_at=NOW.isoformat())
HOL_KR = "어린이날 대체공휴일 시각 검증 전용 긴 이름"
HOL_JP = "建国記念の日の振替休日・視覚検証用の長い名前"

def make_event(key, day, title, hour=10, end_day=None):
    all_day = end_day is not None
    start = datetime(2026, 8, day, 0 if all_day else hour, tzinfo=JST)
    end = (datetime(2026, 8, end_day, tzinfo=JST) if all_day else start + timedelta(hours=1))
    return dict(COMMON, id=key, title=title, start_at=start.isoformat(), end_at=end.isoformat(),
                is_all_day=all_day, is_cancelled=False, calendar_id=CAL, label_color=None,
                description=None, series_id=None, series_occurrence_date=None)

class Fixture:
    def __init__(self, lunar):
        self.event_writes = []
        self.unhandled = []
        self.page_errors = []
        self.calls = []
        self.blocked_origins = set()
        self.events = (
            [make_event(f"four-{i}", 4, f"날짜 4 일정 {i}", 8+i) for i in range(3)] +
            [make_event(f"three-{i}", 5, f"날짜 5 일정 {i}", 8+i) for i in range(3)] +
            [make_event("multiday", 11, "여러 날 일정", end_day=13)] +
            [make_event(f"mix-{i}", 12, f"혼합 일정 {i}", 8+i) for i in range(2)] +
            [make_event("drag", 19, "시각 검증용 이동 일정", 11)] +
            [make_event(f"row-{day}-{i}", day, f"{day}일 밀집 일정 {i}", 8+i)
             for day in (1, 8, 15, 22, 29, 31) for i in range(5)]
        )
        self.holidays = [
            dict(date="2026-08-04", localName=HOL_KR, countryCode="KR"),
            dict(date="2026-08-12", localName=HOL_JP, countryCode="JP"),
        ]
        self.pref = dict(user_id=USER, app_theme="ocean", holiday_countries=["KR", "JP"],
                         show_lunar=lunar, last_label_color=None,
                         created_at=NOW.isoformat(), updated_at=NOW.isoformat())
        self.user = dict(id=USER, email="smoke@example.invalid", aud="authenticated",
                         user_metadata=dict(full_name="가짜 테스트"), app_metadata={})

    def handle(self, route):
        req = route.request
        u = urlsplit(req.url)
        origin = f"{u.scheme}://{u.netloc}"
        path, meth = u.path, req.method
        if origin not in (APP, SUPA):
            # No CDN, real provider, analytics, or internet requests from the app's page.
            self.blocked_origins.add(origin)
            return route.abort()
        if origin == APP and meth == "GET" and (
            path in ("/calendar", "/manifest.json", "/manifest.webmanifest", "/logo.webp", "/favicon.ico",
                     "/apple-touch-icon.png", "/icon.png", "/sw.js")
            or path.startswith(("/_next/", "/icons/"))
            or (not path.startswith("/api/") and req.resource_type == "image")
        ):
            return route.continue_()
        # All data calls on either origin must be handled here, never sent onward.
        heads = {
            "access-control-allow-origin": APP,
            "access-control-allow-headers": req.headers.get("access-control-request-headers", "*"),
            "access-control-allow-methods": "GET,POST,PATCH,OPTIONS",
            "access-control-allow-credentials": "true",
        }
        def ok(payload=None, status=200):
            if status == 204:
                return route.fulfill(status=204, headers=heads, body="")
            return route.fulfill(status=status, headers=heads, json=payload)
        if meth == "OPTIONS":
            return ok(status=204)
        self.calls.append((meth, path))
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        if origin == APP and path == "/api/family/me" and meth == "POST":
            return ok(dict(familyId=FAMILY, appRole="member"))
        if origin == APP and path == "/api/holidays" and meth == "GET":
            return ok(dict(holidays=self.holidays))
        if origin == APP and path == "/api/events/drag" and meth == "PATCH":
            body = req.post_data_json
            self.event_writes.append((path, body))
            existing = next(e for e in self.events if e["id"] == "drag")
            existing.update(start_at=body["startAt"], end_at=body["endAt"])
            return ok(existing)
        if origin == SUPA and path == "/auth/v1/user" and meth == "GET":
            return ok(self.user)
        if origin == SUPA and path == "/realtime/v1/api/broadcast" and meth == "POST":
            return ok({}, 202)
        if origin == SUPA and path.startswith("/rest/v1/") and meth == "GET":
            table = path.rsplit("/", 1)[-1]
            calendars = [dict(COMMON, id=CAL, name="검증용 캘린더", color="#168c65")]
            members = [dict(COMMON, id="synthetic-member", user_id=USER, role="owner",
                            display_name="가짜 테스트", email=self.user["email"])]
            by_table = {
                "families": [dict(id=FAMILY, name="가짜 가족", invite_code=None)],
                "family_members": members, "calendars": calendars, "user_preferences": [self.pref],
                "calendar_members": [], "user_calendar_preferences": [], "event_reminders": [],
                "recurrence_rules": [], "recurrence_series": [], "push_subscriptions": [],
                "shopping_lists": [], "shopping_items": [], "reminder_groups": [], "reminder_group_members": [],
            }
            if table == "events":
                if "title" in q:
                    return ok([])
                # Actual getEvents() sends RFC 3339 + '.lt.' filter and '.gte.' in an OR.
                upper = q["start_at"][3:] if q.get("start_at", "").startswith("lt.") else None
                lower = re.search(r"start_at\.gte\.([^,)]+)", q.get("or", ""))
                end_limit = datetime.fromisoformat(upper) if upper else None
                start_limit = datetime.fromisoformat(lower.group(1)) if lower else None
                out = []
                for e in self.events:
                    st, en = (datetime.fromisoformat(e[k]) for k in ("start_at", "end_at"))
                    if ((not end_limit or st < end_limit) and
                        (not start_limit or st >= start_limit or (e["is_all_day"] and en >= start_limit))):
                        out.append(e)
                return ok(sorted(out, key=lambda e: datetime.fromisoformat(e["start_at"])))
            if table in by_table:
                items = by_table[table]
                if "vnd.pgrst.object+json" in req.headers.get("accept", ""):
                    return ok(items[0] if items else None)
                return ok(items)
        self.unhandled.append((origin, meth, path))
        return ok({"error": "unhandled synthetic request"}, 404)

    def context(self, browser, width, height, theme):
        ctx = browser.new_context(viewport={"width": width, "height": height}, device_scale_factor=2,
                                  is_mobile=True, has_touch=True, locale="ko-KR",
                                  timezone_id="Asia/Tokyo", color_scheme=theme,
                                  reduced_motion="reduce", service_workers="block",
                                  user_agent="Mozilla/5.0 (Linux; Android 15; KoKoFixture) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36")
        session = dict(access_token="synthetic.token.invalid", refresh_token="synthetic-only",
                       token_type="bearer", expires_in=3600, expires_at=2050000000, user=self.user)
        ctx.add_cookies([dict(name="koko_theme", value="ocean", url=APP)])
        ctx.add_init_script(f"""if (location.origin === {json.dumps(APP)}) {{
          localStorage.setItem("sb-127-auth-token", JSON.stringify({json.dumps(session)}));
          localStorage.setItem("theme", {json.dumps(theme)});
        }}""")
        ctx.route("**/*", self.handle)
        ctx.route_web_socket("**/*", lambda websocket: None)
        return ctx

def rect(locator):
    box = locator.bounding_box()
    assert box, locator
    return box

def xy(box):
    return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

def cd_touch(cdp, name, x=0, y=0):
    cdp.send("Input.dispatchTouchEvent", {"type": name, "touchPoints":
             [] if name in ("touchEnd", "touchCancel") else [{"x": x, "y": y, "id": 1}]})

def slide(cdp, a, b, steps=14):
    for i in range(1, steps + 1):
        cd_touch(cdp, "touchMove", a[0] + (b[0]-a[0])*i/steps, a[1] + (b[1]-a[1])*i/steps)

def assertion_point(el):
    return el.evaluate("""e => {
      const b=e.getBoundingClientRect();
      const row=e.closest('[data-testid="calendar-grid"]');
      const r=row.getBoundingClientRect();
      const hit=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);
      const cell=e.parentElement.parentElement.getBoundingClientRect();
      return b.top>=r.top && b.bottom<=r.bottom+0.5 &&
        b.bottom<=cell.bottom+0.5 && e.contains(hit);
    }""")

def reveal(locator):
    locator.scroll_into_view_if_needed()
    expect(locator).to_be_in_viewport()

def test_case(browser, width, height, theme, lunar):
    f = Fixture(lunar)
    c = f.context(browser, width, height, theme)
    p = c.new_page()
    p.set_default_timeout(6500)
    p.on("pageerror", lambda error: f.page_errors.append(str(error)))
    p.clock.set_fixed_time(NOW)
    p.goto(APP + "/calendar", wait_until="domcontentloaded", timeout=30000)
    button = lambda name: p.get_by_role("button", name=name, exact=True)
    day = lambda d, m=8: button(f"2026년 {m}월 {d}일")
    cell = lambda d: day(d).locator("..")
    single = lambda d: cell(d).locator("[data-event-id]:not([data-multi-day])")
    more = lambda d,n: cell(d).get_by_role("button", name=f"2026년 8월 {d}일 일정 {n}개 더 보기", exact=True)
    chip = lambda id: p.locator(f'[data-event-id="{id}"]')
    month = lambda m: p.get_by_test_id("calendar-tab-header").get_by_role("button", name=f"2026년 {m}월", exact=True)
    grid = p.get_by_test_id("calendar-grid")
    dialog = p.get_by_role("dialog")
    tag = f"{width}x{height}-{theme}-lunar{int(lunar)}"
    try:
        expect(month(8)).to_be_visible()
        expect(p.locator("html")).to_have_class(re.compile(r"\b"+theme+r"\b"))
        expect(p.locator("html")).to_have_attribute("data-theme","ocean")
        expect(grid.locator('button[aria-label$="일"][aria-label^="2026년 "]')).to_have_count(42)
        expect(cell(4).get_by_text(HOL_KR, exact=True)).to_be_visible()
        expect(single(4)).to_have_count(2)
        expect(single(5)).to_have_count(3)
        expect(cell(5).locator('button[aria-label$="개 더 보기"]')).to_have_count(0)
        expect(more(4, 1)).to_have_text("+1")
        for d, text in ((4, HOL_KR), (12, HOL_JP)):
            h = cell(d).get_by_text(text, exact=True)
            reveal(h)
            expect(h).to_have_attribute("title", text)
            expect(h).to_have_css("text-overflow", "clip")
            expect(h).to_have_css("white-space", "nowrap")
            expect(h).to_have_css("overflow-x", "hidden")
            assert h.evaluate("e => e.scrollWidth > e.clientWidth"), ("title did not overflow", text)
            assert h.evaluate("e => e.textContent.indexOf('…') === -1")
        reveal(more(12, 1))
        expect(single(12)).to_have_count(1)
        assert assertion_point(more(12, 1))
        # At least one real multiday overlay intersects the holiday date without covering it.
        mixed_rect = rect(cell(12))
        h_rect = rect(cell(12).get_by_text(HOL_JP, exact=True))
        parts = [rect(x) for x in chip("multiday").all()]
        in_col = [b for b in parts if b["x"] <= xy(mixed_rect)[0] < b["x"]+b["width"]]
        assert in_col and all(b["y"]+b["height"] <= h_rect["y"]+0.5 or
                              h_rect["y"]+h_rect["height"] <= b["y"]+0.5 for b in in_col), (parts,h_rect)

        for how in ("touch", "keyboard"):
            reveal(more(4, 1))
            assert assertion_point(more(4, 1))
            if how == "touch":
                p.touchscreen.tap(*xy(rect(more(4, 1))))
            else:
                single(4).last.focus()
                p.keyboard.press("Tab")
                expect(more(4, 1)).to_be_focused()
                p.keyboard.press("Enter")
            expect(dialog).to_be_visible()
            expect(dialog.get_by_role("heading", name=re.compile(r"8월 4일"))).to_be_visible()
            for i in range(3):
                expect(dialog.get_by_text(f"날짜 4 일정 {i}", exact=True)).to_be_visible()
            p.keyboard.press("Escape")
            expect(dialog).to_have_count(0)

        # Real native scroll in a six-week view with enough dense rows to overflow in all four cases.
        gridbox = rect(grid)
        assert grid.evaluate("e => e.scrollHeight > e.clientHeight"), "fixture does not require scroll"
        cdp = c.new_cdp_session(p)
        scroll_from = (gridbox["x"]+gridbox["width"]/2, gridbox["y"]+gridbox["height"]-36)
        scroll_to = (scroll_from[0], gridbox["y"]+50)
        old_top = grid.evaluate("e => e.scrollTop")
        cd_touch(cdp, "touchStart", *scroll_from)
        slide(cdp, scroll_from, scroll_to)
        cd_touch(cdp, "touchEnd")
        p.wait_for_function("(old) => document.querySelector('[data-testid=calendar-grid]').scrollTop > old", arg=old_top)
        reveal(more(31, 2))
        assert assertion_point(more(31, 2))
        expect(more(31, 2)).to_have_text("+2")

        # Drag is measured using the actual adapter; only the synthetic handler can accept the PATCH.
        reveal(chip("drag"));reveal(day(20))
        a,b=xy(rect(chip("drag"))),xy(rect(day(20)))
        cd_touch(cdp,"touchStart",*a)
        expect(chip("drag")).to_have_class(re.compile(r"opacity-30"), timeout=3000)
        slide(cdp,a,b)
        expect(cell(20)).to_have_attribute("data-drag-preview","start",timeout=3000)
        with p.expect_response(lambda r: r.url == APP+"/api/events/drag" and r.request.method=="PATCH") as response:
            cd_touch(cdp,"touchEnd")
        assert response.value.status==200
        expect(cell(20).locator('[data-event-id="drag"]')).to_be_visible()
        assert len(f.event_writes)==1 and f.event_writes[0][0]=="/api/events/drag",f.event_writes
        moved = datetime.fromisoformat(f.event_writes[0][1]["startAt"]).astimezone(JST)
        assert (moved.month,moved.day,moved.hour)==(8,20,11),moved
        expect(month(8)).to_be_visible()  # drag must not be mistaken for a month swipe

        # Swipe left and right on the calendar grid itself, not next/prev buttons or simulated React events.
        # The weekday strip has no draggable node. Reveal it after previous scrolling.
        dow = grid.get_by_text("일", exact=True)
        reveal(dow)
        _,fy = xy(rect(dow))
        for dest,a,b in ((9,(width*.83,fy),(width*.18,fy)),
                          (8,(width*.18,fy),(width*.83,fy))):
            cd_touch(cdp,"touchStart",*a)
            slide(cdp,a,b,steps=8)
            cd_touch(cdp,"touchEnd")
            expect(month(dest)).to_be_visible()
            expect(day(20,dest)).to_be_visible()
        assert len(f.event_writes)==1, f.event_writes
        assert not f.page_errors and not f.unhandled, (f.page_errors,f.unhandled)
        assert (("POST","/api/family/me") in f.calls and ("GET","/rest/v1/events") in f.calls
                and ("GET","/api/holidays") in f.calls), f.calls
        print(f"{tag}: PASS core +1, keyboard, clipping, mixed, 6-row scroll/swipe/drag")
    except BaseException:
        print(f"{tag}: unfinished evidence\nUnhandled={f.unhandled}\nPage errors={f.page_errors}\nLast calls={f.calls[-15:]}",
              flush=True)
        artifact_dir=os.getenv("SMOKE_DIAGNOSTICS", "")
        if artifact_dir:
            try:
                p.screenshot(path=f"{artifact_dir}/{tag}.png", timeout=4500)
            except Exception as error:
                print(f"{tag}: unable to record local diagnostics: {error}", flush=True)
        raise
    finally:
        c.close()

if __name__ == "__main__":
    results=[]
    import traceback
    with sync_playwright() as pw:
        b = pw.chromium.launch(headless=True, args=[
            "--disable-background-networking",
            "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
        ])
        for w,h,t,l in ((344,568,"light",False),(344,568,"dark",True),
                        (393,620,"light",True),(393,620,"dark",False)):
            try:
                test_case(b,w,h,t,l)
                results.append(True)
            except Exception:
                traceback.print_exc()
                results.append(False)
        b.close()
    print(f"Browser acceptance matrix: {sum(results)}/{len(results)}")
    raise SystemExit(0 if all(results) else 1)
