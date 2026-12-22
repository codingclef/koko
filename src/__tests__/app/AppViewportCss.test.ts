import fs from 'node:fs'
import path from 'node:path'

const css = fs.readFileSync(path.join(process.cwd(), 'src/app/globals.css'), 'utf8')

describe('app viewport height CSS', () => {
  it('일반 브라우저는 dynamic viewport 높이를 사용한다', () => {
    expect(css).toContain('--app-viewport-height: 100dvh;')
  })

  it('상단 여백은 기본 0이며 설치형 iOS에서만 안전 영역 안에서 최대 16px 추가한다', () => {
    expect(css).toMatch(/:root\s*\{[^}]*--ios-header-gap: 0px;/)
    expect(css).toMatch(
      /@media \(display-mode: standalone\), \(display-mode: fullscreen\) \{\s*@supports \(-webkit-touch-callout: none\) \{\s*:root \{[^}]*--ios-header-gap: min\(16px, env\(safe-area-inset-top, 0px\)\);/
    )
  })

  it('일반 브라우저와 Android에서는 반복 화면 상단 위치를 유지한다', () => {
    expect(css).toMatch(/:root\s*\{[^}]*--ios-overlay-top: 0px;/)
    expect(css).toMatch(
      /@media \(display-mode: standalone\), \(display-mode: fullscreen\) \{\s*@supports \(-webkit-touch-callout: none\) \{\s*:root \{[^}]*--ios-overlay-top: calc\(env\(safe-area-inset-top, 0px\) \+ var\(--ios-header-gap\)\);/
    )
  })

  it('전체화면 목록 헤더는 기존 아래 여백을 우선 줄이고 48px 기본 위치를 유지한다', () => {
    expect(css).toMatch(/\.koko-fullscreen-list-header\s*\{[^}]*padding-top: max\(3rem, var\(--ios-overlay-top\)\);[^}]*padding-bottom: max\(0px, calc\(4rem - max\(3rem, var\(--ios-overlay-top\)\)\)\);/)
    for (const [file, count] of [
      ['calendar/CalendarListSheet.tsx', 1],
      ['calendar/CalendarDetailScreen.tsx', 1],
      ['reminders/ReminderGroupListSheet.tsx', 1],
      ['reminders/ReminderGroupDetailScreen.tsx', 1],
    ] as const) {
      const component = fs.readFileSync(path.join(process.cwd(), 'src/components', file), 'utf8')
      expect(component.match(/koko-fullscreen-list-header/g)).toHaveLength(count)
    }
  })

  it('홈 제목과 버튼만 레이아웃 흐름을 건드리지 않고 최대 4px 내려준다', () => {
    expect(css).toMatch(/\.koko-home-header-clearance\s*\{[^}]*position: relative;[^}]*inset-block-start: min\(4px, var\(--ios-header-gap\)\);/)
    for (const [file, count] of [['ReminderTab.tsx', 4], ['SettingsTab.tsx', 1]] as const) {
      const component = fs.readFileSync(path.join(process.cwd(), 'src/components/tabs', file), 'utf8')
      expect(component.match(/koko-home-header-clearance/g)).toHaveLength(count)
    }
  })

  it('fullscreen으로 보고되는 iOS 홈화면 앱도 large viewport 높이를 사용한다', () => {
    expect(css).toMatch(
      /@media \(display-mode: standalone\), \(display-mode: fullscreen\) \{\s*@supports \(-webkit-touch-callout: none\) \{\s*:root \{[^}]*--app-viewport-height: 100vh;[^}]*\}\s*@supports \(height: 100lvh\) \{\s*:root \{\s*--app-viewport-height: 100lvh;/
    )
  })

  it('standalone PWA는 large viewport 높이와 fallback을 사용한다', () => {
    const standaloneRules = css.match(
      /@media \(display-mode: standalone\) \{[\s\S]*?--app-viewport-height: 100vh;[\s\S]*?@supports \(height: 100lvh\) \{[\s\S]*?--app-viewport-height: 100lvh;/
    )

    expect(standaloneRules).not.toBeNull()
  })

  it('루트 오버스크롤을 차단하고 탭 셸에서는 문서 스크롤을 잠근다', () => {
    expect(css).toMatch(/html,\s*body\s*\{\s*overscroll-behavior:\s*none;\s*\}/)
    expect(css).toMatch(
      /html:has\(\[data-testid="tabs-shell"\]\),\s*html:has\(\[data-testid="tabs-shell"\]\)\s+body\s*\{\s*overflow:\s*hidden;\s*overscroll-behavior:\s*none;\s*\}/
    )

    const tabsShell = fs.readFileSync(path.join(process.cwd(), 'src/components/TabsShell.tsx'), 'utf8')
    const calendarGrid = fs.readFileSync(path.join(process.cwd(), 'src/components/calendar/CalendarGrid.tsx'), 'utf8')
    expect(tabsShell).toContain('data-testid="reminders-scroll-region"')
    expect(tabsShell).toContain('data-testid="settings-scroll-region"')
    expect(tabsShell.match(/overscroll-y-none/g)).toHaveLength(2)
    expect(calendarGrid).toContain('overscroll-y-none')
  })
})
