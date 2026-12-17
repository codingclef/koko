import type { Metadata, Viewport } from 'next'
import { ThemeProvider } from 'next-themes'
import { PreHydrationSplash } from '@/components/PreHydrationSplash'
import { DevicePrivacyGate } from '@/components/DevicePrivacyGate'
import './globals.css'
import './home-screen-touch.css'

export const metadata: Metadata = {
  title: 'Koko',
  description: '가족과 함께하는 패밀리 허브',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Koko',
  },
  other: {
    'mobile-web-app-capable': 'yes',
  },
}

export const viewport: Viewport = {
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fafaf9' },
    { media: '(prefers-color-scheme: dark)', color: '#0f0e0d' },
  ],
}

// navigator.standalone also covers iOS Home Screen apps reporting fullscreen.
const HOME_SCREEN_TOUCH_SCRIPT = `(function(){var n=window.navigator;var ua=n.userAgent;var coarse=window.matchMedia('(any-pointer: coarse)').matches;var standalone=coarse&&window.matchMedia('(display-mode: standalone)').matches;var ios=/iPhone|iPad|iPod/i.test(ua)||(n.platform==='MacIntel'&&n.maxTouchPoints>1&&coarse);var platform=n.userAgentData&&n.userAgentData.platform;var android=platform?platform.toLowerCase()==='android':/(^|[^a-z])Android([^a-z]|$)/i.test(ua);if((ios&&(n.standalone===true||standalone))||(android&&standalone)){document.documentElement.setAttribute('data-home-screen-touch','');}})();`

// Applies accent theme and dark class before first paint to prevent FOUC.
// next-themes stores dark/light preference under 'theme' key in localStorage.
const HEAD_SCRIPT = `(function(){var de=document.documentElement;var k='koko_theme';var ls=null;try{ls=localStorage.getItem(k);}catch(e){}if(ls){de.setAttribute('data-theme',ls);}else{var m=document.cookie.match('(?:^|;)\\s*'+k+'=([^;]+)');if(m)de.setAttribute('data-theme',m[1]);}var t=null;try{t=localStorage.getItem('theme');}catch(e){}var dark=(t==='dark')||(t!=='light'&&window.matchMedia('(prefers-color-scheme:dark)').matches);de.classList.add(dark?'dark':'light');})();`

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang="ko"
      className="h-full antialiased"
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: HEAD_SCRIPT }} />
        <link rel="preconnect" href="https://cdn.jsdelivr.net" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
        />
        <link
          rel="stylesheet"
          href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard-jp.min.css"
        />
        <link rel="preload" href="/logo.webp" as="image" />
        <style dangerouslySetInnerHTML={{ __html: `#koko-pre-splash{background:#fafaf9}@media(prefers-color-scheme:dark){#koko-pre-splash{background:#0f0e0d}}.light #koko-pre-splash{background:#fafaf9}.dark #koko-pre-splash{background:#0f0e0d}` }} />
        <script dangerouslySetInnerHTML={{ __html: HOME_SCREEN_TOUCH_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col bg-[var(--background)] text-[var(--foreground)]">
        <PreHydrationSplash />
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
          <DevicePrivacyGate>{children}</DevicePrivacyGate>
        </ThemeProvider>
      </body>
    </html>
  )
}
