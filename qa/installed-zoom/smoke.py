#!/usr/bin/env python3
"""#272 browser acceptance add-on after the v0.9.8 holiday release.
Run only in an approved Ubuntu Chromium runner.
Needs exact runtime candidate at 127.0.0.1:3210 and the staged e49c567a #277
synthetic fixture file. No network writes; normal web and installed-mode
contexts each receive fake data and actual browser touch input.
"""
import hashlib
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

FIXTURE_SHA = "e49c567a4e5eb7177c9dca28bfb11e84c1494d3acbe191d8b45350581649a4d8"
raw = Path(sys.argv[1]).read_bytes()
assert hashlib.sha256(raw).hexdigest() == FIXTURE_SHA, "Use the reviewed synthetic fixture"
original = raw.decode("utf-8")
context_line = '        ctx.add_cookies([dict(name="koko_theme", value="ocean", url=APP)])'
gate = r"""
        script = '''(() => {
          if (location.origin !== 'http://127.0.0.1:3210') return;
          const original = window.matchMedia.bind(window);
          window.matchMedia = (query) => {
            const result = original(query);
            if (query === '(display-mode: standalone)') {
              return new Proxy(result, { get(target, key) {
                if (key === 'matches') return __STANDALONE__;
                const value = Reflect.get(target, key, target);
                return typeof value === 'function' ? value.bind(target) : value;
              } });
            }
            return result;
          };
          Object.defineProperty(navigator, 'userAgentData', {
            configurable: true, value: { platform: 'Android', mobile: true, brands: [] },
          });
        })();'''
        ctx.add_init_script(script.replace("__STANDALONE__", "true" if QA_STANDALONE else "false"))
"""
assert context_line in original
updated = original.replace(context_line, context_line+gate, 1)
anchor = "        expect(month(8)).to_be_visible()"
extra = r"""
        assert p.locator("html").evaluate("e=>e.hasAttribute('data-home-screen-touch')") is QA_STANDALONE
        # Preserve the exact v0.9.8 ordinary wrapper and the ordinary scroller's default.
        # Only installed mode narrows the nearest scroller and wrapper to vertical panning.
        wrapper_action = "pan-y" if QA_STANDALONE else "pan-y pinch-zoom"
        grid_action = "pan-y" if QA_STANDALONE else "auto"
        expect(p.locator(".calendar-touch-navigation")).to_have_css("touch-action", wrapper_action)
        expect(grid).to_have_css("touch-action", grid_action)
        # A separate native CDP rolling touch verifies real 6-week scroll later in test_case;
        # don't infer scrollability from computed style (both conditions independently checked).
        mode = "installed" if QA_STANDALONE else "ordinary"
        print(f"{mode}: CSS wrapper={wrapper_action} grid={grid_action}", flush=True)
"""
assert anchor in updated
updated = updated.replace(anchor, anchor+extra, 1)
# Amplify one known synthetic label to require real wrapping at 344px.
updated = updated.replace(
    'HOL_KR = "어린이날 대체공휴일 시각 검증 전용 긴 이름"',
    'HOL_KR = "어린이날 대체공휴일 (봄에 열리는 행사를 기념하는 날의 임시 대체휴일 — 이름 전체가 두 줄 이상에 보이는지 확인하는 테스트)"',
    1,
)
# These additional exact-date holidays are on a day with no regular events.
only_anchor = '            dict(date="2026-08-12", localName=HOL_JP, countryCode="JP"),'
assert updated.count(only_anchor) == 1
updated = updated.replace(only_anchor, only_anchor + '''
            dict(date="2026-08-14", localName="振替休日（日本のサンプル）", countryCode="JP"),
            dict(date="2026-08-14", localName="광복절 대체공휴일(한국어 예시)", countryCode="KR"),''', 1)
plus_anchor = '        expect(more(4, 1)).to_have_text("+1")'
assert updated.count(plus_anchor) == 1
updated = updated.replace(plus_anchor, plus_anchor + '''
        expect(more(4, 1)).to_have_css("text-align", "center")''', 1)
sheet_anchor = '            expect(dialog.get_by_role("heading", name=re.compile(r"8월 4일"))).to_be_visible()'
assert updated.count(sheet_anchor) == 1
updated = updated.replace(sheet_anchor, sheet_anchor + '''
            section = dialog.get_by_role("region", name="공휴일")
            label = section.get_by_text(HOL_KR, exact=True)
            expect(label).to_have_attribute("lang", "ko")
            expect(label).to_have_css("white-space", "normal")
            expect(label).to_have_css("overflow-wrap", "anywhere")
            assert label.evaluate("""e => {
                const r = document.createRange(); r.selectNodeContents(e);
                return new Set([...r.getClientRects()].map(b => Math.round(b.top))).size >= 2
            }"""), "Long Korean holiday did not visibly wrap in the narrow real sheet"
            expect(section.get_by_role("button")).to_have_count(0)''', 1)
scroll_anchor = '        # Real native scroll in a six-week view'
assert updated.count(scroll_anchor) == 1
updated = updated.replace(scroll_anchor, '''
        reveal(day(14))
        day(14).tap()
        expect(dialog).to_be_visible()
        section_only = dialog.get_by_role("region", name="공휴일")
        only_rows = section_only.get_by_role("listitem")
        expect(only_rows).to_have_text(["振替休日（日本のサンプル）", "광복절 대체공휴일(한국어 예시)"])
        expect(only_rows.nth(0)).to_have_attribute("lang", "ja")
        expect(only_rows.nth(1)).to_have_attribute("lang", "ko")
        expect(dialog.get_by_text("이날은 일정이 없어요.", exact=True)).to_have_count(0)
        expect(dialog.get_by_text(HOL_KR, exact=True)).to_have_count(0)
        p.keyboard.press("Escape")
        expect(dialog).to_have_count(0)
        # Reset incidental scroll from the additional interaction so the next native touch assertion
        # always has remaining content below it; scroll movement itself must still be real.
        grid.evaluate("e => {e.scrollTop = 0}")

''' + scroll_anchor, 1)
only_assertion_decl = '        expect(more(31, 2)).to_have_text("+2")'
assert updated.count(only_assertion_decl) == 1
updated = updated.replace(only_assertion_decl, only_assertion_decl + '''
        expect(more(31, 2)).to_have_css("text-align", "center")''', 1)
ns = {"__name__": "qa_reused_fixture", "QA_STANDALONE": False}
exec(compile(updated, "qa-month-chips-plus-272.py", "exec"), ns)
passed = 0
with sync_playwright() as pw:
    b = pw.chromium.launch(headless=True, args=[
        "--disable-background-networking",
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1",
    ])
    for standalone in (False, True):
        ns["QA_STANDALONE"] = standalone
        ns["test_case"](b, 344, 568, "dark", True)
        passed += 1
    b.close()
assert passed == 2
print("Both modes: native touch-scroll/swipe/drag, centered +N, and full holiday sheet via tap/keyboard")
