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
})
