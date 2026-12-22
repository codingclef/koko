import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

const layout = fs.readFileSync(path.join(process.cwd(), 'src/app/layout.tsx'), 'utf8')
const css = fs.readFileSync(path.join(process.cwd(), 'src/app/home-screen-touch.css'), 'utf8')
const boot = layout.match(/const HOME_SCREEN_TOUCH_SCRIPT = `([^`]+)`/)?.[1]

describe('installed touch zoom', () => {
  it.each([
    ['Android phone UAData', { data: 'Android', mobile: true }, 'standalone', true, true],
    ['Android tablet UAData', { data: 'Android', mobile: false }, 'standalone', true, true],
    ['Android fallback UA', { ua: 'Mozilla/5.0 (Linux; Android 15)' }, 'standalone', true, true],
    ['Android fallback with empty UAData', { data: '', ua: 'Mozilla/5.0 (Android 15)' }, 'standalone', true, true],
    ['iPhone legacy home screen', { ua: 'Mozilla/5.0 (iPhone)', native: true }, 'fullscreen', true, true],
    ['iPhone standalone media', { ua: 'Mozilla/5.0 (iPhone)' }, 'standalone', true, true],
    ['iPad desktop UA home screen', { ua: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', points: 5, native: true }, 'fullscreen', true, true],
    ['iPhone browser', { ua: 'Mozilla/5.0 (iPhone)', native: false }, 'browser', true, false],
    ['iPad desktop UA browser', { ua: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', points: 5 }, 'browser', true, false],
    ['Android browser', { data: 'Android', mobile: true }, 'browser', true, false],
    ['Android mere fullscreen', { data: 'Android', mobile: true }, 'fullscreen', true, false],
    ['Android standalone without coarse', { data: 'Android', mobile: false }, 'standalone', false, false],
    ['Windows touch PWA', { data: 'Windows', platform: 'Win32', points: 10 }, 'standalone', true, false],
    ['ChromeOS touch PWA', { data: 'Chrome OS', points: 10 }, 'standalone', true, false],
    ['macOS native standalone flag', { ua: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', points: 0, native: true }, 'standalone', false, false],
    ['macOS native standalone with coarse but no touch display', { ua: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', points: 0, native: true }, 'standalone', true, false],
    ['MacIntel touches but only a fine pointer', { ua: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', points: 5, native: true }, 'standalone', false, false],
    ['UAData takes precedence over contradictory UA', { data: 'Windows', ua: 'unused contradictory Android UA' }, 'standalone', true, false],
    ['Windows UA fallback', { ua: 'Mozilla/5.0 (Windows NT)' }, 'standalone', true, false],
    ['bounded Android UA fallback', { ua: 'Mozilla/5.0 (NotAnAndroidClient)' }, 'standalone', true, false],
  ] as const)('gates %s', (_label, fixture, display, coarse, expected) => {
    const f = fixture as { data?: string; mobile?: boolean; ua?: string; platform?: string; points?: number; native?: boolean }
    const setAttribute = jest.fn()
    expect(boot).toBeDefined()
    vm.runInNewContext(boot!, {
      window: {
        navigator: {
          standalone: f.native,
          userAgent: f.ua ?? 'Mozilla/5.0',
          userAgentData: f.data === undefined ? undefined : { platform: f.data, mobile: f.mobile },
          platform: f.platform,
          maxTouchPoints: f.points ?? 0,
        },
        matchMedia: (query: string) => ({
          matches: query === '(any-pointer: coarse)' ? coarse : query === '(display-mode: standalone)' && display === 'standalone',
        }),
      },
      document: { documentElement: { setAttribute } },
    })
    if (expected) expect(setAttribute).toHaveBeenCalledWith('data-home-screen-touch', '')
    else expect(setAttribute).not.toHaveBeenCalled()
  })

  it('limits calendar zoom only when installed and keeps native vertical panning', () => {
    const calendar = fs.readFileSync(path.join(process.cwd(), 'src/components/tabs/CalendarTab.tsx'), 'utf8')
    expect(css).toMatch(/html\[data-home-screen-touch\] :where\(body, [^)]*\.overflow-y-auto[^)]*\) \{\s*touch-action: pan-x pan-y;/)
    expect(css).toMatch(/^html\[data-home-screen-touch\] \.calendar-touch-navigation,\nhtml\[data-home-screen-touch\] \.calendar-touch-navigation \.overflow-y-auto \{\s*touch-action: pan-y;/m)
    expect(css).toMatch(/^\.calendar-touch-navigation \{\s*touch-action: pan-y pinch-zoom;\s*\}/m)
    expect(css).not.toMatch(/^\.calendar-touch-navigation \.overflow-y-auto/m)
    expect(calendar).not.toMatch(/style=\{\{\s*touchAction: isModalOpen/)
    expect(calendar).toContain("isModalOpen ? '' : ' calendar-touch-navigation'")
    expect(calendar).toContain("requireSingleTouch: () => document.documentElement.hasAttribute('data-home-screen-touch')")
    expect(css).not.toMatch(/!important/)
    expect(css).toMatch(/html\[data-home-screen-touch\] \.pwa-focus-min \{\s*font-size: max\(16px, 1rem\);/)
    expect(layout).not.toMatch(/userScalable|maximumScale|minimumScale/)
    expect(boot).not.toMatch(/preventDefault|touchstart|touchend|gesturestart/)
  })

  it('blocks vertical bounce on non-overflowing tab regions without blocking fixed overlays', () => {
    expect(css).toMatch(/html\[data-home-screen-touch\] \[data-testid="tabs-shell"\] > nav \{\s*touch-action: none;\s*\}/)
    expect(css).toMatch(/html\[data-home-screen-touch\] \.calendar-touch-navigation:has\(\[data-testid="calendar-grid"\]\[data-scrollable-y="false"\]\) \{\s*touch-action: pan-x;\s*\}/)
    expect(css).toMatch(/html\[data-home-screen-touch\] \.calendar-touch-navigation \[data-testid="calendar-grid"\]\[data-scrollable-y="false"\] \{\s*touch-action: none;\s*\}/)
    expect(css).toMatch(/html\[data-home-screen-touch\] \[data-testid="reminders-scroll-region"\]\[data-scrollable-y="false"\]:not\(:has\(\.fixed\.inset-0\)\),\s*html\[data-home-screen-touch\] \[data-testid="settings-scroll-region"\]\[data-scrollable-y="false"\]:not\(:has\(\.fixed\.inset-0\)\) \{\s*touch-action: pan-x;\s*\}/)
    expect(css).toMatch(/html\[data-home-screen-touch\] \.calendar-touch-navigation:has\(\[data-testid="calendar-grid"\]\[data-scrollable-y="false"\]\) \.overflow-x-auto,\s*html\[data-home-screen-touch\] \[data-testid="reminders-scroll-region"\]\[data-scrollable-y="false"\]:not\(:has\(\.fixed\.inset-0\)\) \.overflow-x-auto,\s*html\[data-home-screen-touch\] \[data-testid="settings-scroll-region"\]\[data-scrollable-y="false"\]:not\(:has\(\.fixed\.inset-0\)\) \.overflow-x-auto \{\s*touch-action: pan-x;\s*\}/)
  })
})
