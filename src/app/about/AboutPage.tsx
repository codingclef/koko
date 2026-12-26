'use client'

import { useEffect, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { ArrowRight, Bell, Check, ExternalLink, Moon, Sun } from 'lucide-react'
import { AboutDemo, type AboutDemoView } from './AboutDemo'
import { aboutCopy, type AboutLocale } from './about-copy'
import { INITIAL_REMINDER_LISTS, KOKO_THEMES } from './about-sample-data'

const GITHUB_URL = 'https://github.com/codingclef/koko'

export function AboutPage() {
  const [locale, setLocale] = useState<AboutLocale>('ko')
  const [demoView, setDemoView] = useState<AboutDemoView>('calendar')

  // Section 2 local-only personalization preview state (never writes to storage/cookies)
  const [selectedThemeId, setSelectedThemeId] = useState<string>(KOKO_THEMES[0].id)
  const [previewDark, setPreviewDark] = useState<boolean>(false)
  const [showHoliday, setShowHoliday] = useState<boolean>(true)
  const [showLunar, setShowLunar] = useState<boolean>(true)

  const copy = aboutCopy[locale]
  const activeTheme = KOKO_THEMES.find((t) => t.id === selectedThemeId) ?? KOKO_THEMES[0]

  useEffect(() => {
    const previousLang = document.documentElement.lang
    document.documentElement.lang = locale === 'ko' ? 'ko' : 'ja'
    return () => {
      document.documentElement.lang = previousLang || 'ko'
    }
  }, [locale])

  const openPreview = (next: AboutDemoView) => {
    setDemoView(next)
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        document.getElementById(`about-${next}-tab`)?.focus({ preventScroll: true })
      })
    }
  }

  return (
    <div className="min-h-dvh bg-[var(--background)] text-[var(--foreground)]">
      <a
        href="#about-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-white focus:px-3 focus:py-2 focus:text-sm focus:font-bold focus:text-stone-900 focus:shadow"
      >
        {copy.skip}
      </a>

      {/* Sticky Header */}
      <header className="sticky top-0 z-20 border-b border-stone-200/90 bg-[var(--background)]/95 backdrop-blur dark:border-stone-800">
        <div className="mx-auto flex min-h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <a href="#about-main" className="flex items-center gap-2.5 font-extrabold tracking-tight text-stone-900 dark:text-stone-100">
            <Image src="/logo.webp" alt="" width={28} height={28} className="rounded-lg" priority />
            <span>Koko</span>
          </a>

          <div className="flex items-center gap-2 sm:gap-4">
            <nav aria-label="Sections" className="hidden items-center gap-4 text-sm font-semibold text-stone-600 dark:text-stone-300 md:flex">
              <a href="#personalization" className="hover:text-stone-900 dark:hover:text-white">
                {copy.navThemes}
              </a>
              <a href="#architecture" className="hover:text-stone-900 dark:hover:text-white">
                {copy.navArchitecture}
              </a>
            </nav>

            <Link
              href="/login"
              prefetch={false}
              className="hidden min-h-9 items-center rounded-xl bg-stone-900 px-3.5 text-xs font-bold text-stone-50 transition-colors hover:bg-stone-800 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-stone-200 sm:inline-flex"
            >
              {copy.loginLink}
            </Link>

            <div
              role="group"
              aria-label={copy.languageLabel}
              className="inline-flex rounded-xl border border-stone-200 bg-stone-100 p-0.5 text-xs font-bold dark:border-stone-800 dark:bg-stone-900"
            >
              <button
                type="button"
                aria-pressed={locale === 'ko'}
                onClick={() => setLocale('ko')}
                className={`min-h-8 rounded-lg px-2.5 transition-colors ${
                  locale === 'ko'
                    ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-800 dark:text-stone-100'
                    : 'text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-200'
                }`}
              >
                한국어
              </button>
              <button
                type="button"
                aria-pressed={locale === 'ja'}
                onClick={() => setLocale('ja')}
                className={`min-h-8 rounded-lg px-2.5 transition-colors ${
                  locale === 'ja'
                    ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-800 dark:text-stone-100'
                    : 'text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-200'
                }`}
              >
                日本語
              </button>
            </div>
          </div>
        </div>
      </header>

      <main id="about-main" tabIndex={-1}>
        {/* Section 1: Hero + Interactive Preview */}
        <section aria-labelledby="hero-title" className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:px-6 lg:grid-cols-[0.92fr_1.08fr] lg:items-start lg:gap-12 lg:py-14">
          <div className="flex flex-col gap-5">
            <div className="inline-flex w-fit items-center rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-xs font-bold text-orange-700 dark:border-orange-500/30 dark:bg-orange-500/10 dark:text-orange-300">
              {copy.betaBadge}
            </div>

            <h1 id="hero-title" className="text-3xl font-extrabold tracking-tight text-stone-900 dark:text-stone-50 sm:text-4xl lg:text-[42px] lg:leading-[1.16]">
              <span className="block">{copy.hero[0]}</span>
              <span className="block text-orange-600 dark:text-orange-400">{copy.hero[1]}</span>
            </h1>

            <p className="max-w-xl text-sm leading-relaxed text-stone-600 dark:text-stone-300 sm:text-base">
              {copy.intro}
            </p>

            <div className="flex flex-wrap gap-2.5">
              <a
                href="#preview"
                onClick={() => openPreview('calendar')}
                className="inline-flex min-h-11 items-center justify-center rounded-xl bg-orange-600 px-5 text-sm font-bold text-white transition-colors hover:bg-orange-700 dark:bg-orange-500 dark:text-stone-950 dark:hover:bg-orange-400"
              >
                {copy.tryCalendar}
              </a>
              <a
                href="#preview"
                onClick={() => openPreview('reminders')}
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-stone-300 bg-white px-5 text-sm font-bold text-stone-800 transition-colors hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-100 dark:hover:bg-stone-800"
              >
                {copy.tryReminders}
              </a>
            </div>

            {/* Compact Reminder Glance Card (matches v1 mockup; clicking switches preview to Reminders tab) */}
            <button
              type="button"
              onClick={() => openPreview('reminders')}
              className="mt-1 rounded-2xl border border-stone-200 bg-white p-4 text-left transition-colors hover:border-orange-300 dark:border-stone-800 dark:bg-stone-900 dark:hover:border-orange-500/40"
            >
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-stone-500 dark:text-stone-400">
                <span>{copy.reminderGlanceTitle}</span>
                <span>{copy.reminderGlanceGroups}</span>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {INITIAL_REMINDER_LISTS.map((list) => (
                  <div
                    key={list.id}
                    className="rounded-xl border border-stone-200/80 bg-stone-50 p-3 dark:border-stone-800 dark:bg-stone-950/60"
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-1">
                      <span className="text-xs font-bold text-stone-900 dark:text-stone-100">
                        {list.title[locale]}
                      </span>
                      <span className="rounded bg-orange-50 px-1.5 py-0.5 text-[10px] font-bold text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
                        {copy.reminderModes[list.mode]}
                      </span>
                    </div>
                    <ul className="space-y-1">
                      {list.items.map((item) => (
                        <li
                          key={item.id}
                          className={`flex items-center gap-1.5 text-[11.5px] ${
                            item.checked
                              ? 'text-stone-400 line-through dark:text-stone-500'
                              : 'text-stone-700 dark:text-stone-300'
                          }`}
                        >
                          <span
                            className={`flex h-3 w-3 shrink-0 items-center justify-center rounded-[3px] border ${
                              item.checked
                                ? 'border-orange-500 bg-orange-500 text-white'
                                : 'border-stone-300 dark:border-stone-600'
                            }`}
                            aria-hidden="true"
                          >
                            {item.checked && <Check className="h-2 w-2" strokeWidth={3} />}
                          </span>
                          <span>{item.label[locale]}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </button>
          </div>

          <AboutDemo locale={locale} view={demoView} setView={setDemoView} />
        </section>

        {/* Section 2: Personalization (8 Themes, Light/Dark, Holidays/Lunar, Web Push) */}
        <section
          id="personalization"
          aria-labelledby="personalization-title"
          className="border-y border-stone-200 bg-stone-100/70 py-12 dark:border-stone-800 dark:bg-stone-900/50 sm:py-16"
        >
          <div className="mx-auto grid max-w-6xl gap-8 px-4 sm:px-6 lg:grid-cols-[0.85fr_1.15fr] lg:items-center lg:gap-12">
            <div>
              <p className="mb-2 text-xs font-extrabold tracking-wide text-orange-600 dark:text-orange-400">
                {copy.personalizationKicker}
              </p>
              <h2 id="personalization-title" className="mb-3 text-2xl font-extrabold tracking-tight text-stone-900 dark:text-stone-50 sm:text-3xl">
                <span className="block">{copy.personalizationHeading[0]}</span>
                <span className="block">{copy.personalizationHeading[1]}</span>
              </h2>
              <p className="text-sm leading-relaxed text-stone-600 dark:text-stone-300 sm:text-base">
                {copy.personalizationIntro}
              </p>
              <p className="mt-3 text-xs text-stone-500 dark:text-stone-400">
                {copy.themePreviewNote}
              </p>
            </div>

            <div
              className={`rounded-2xl border p-4 transition-colors sm:p-5 ${
                previewDark
                  ? 'border-stone-700 bg-stone-950 text-stone-100'
                  : 'border-stone-200 bg-white text-stone-900'
              }`}
            >
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap items-center gap-2" role="group" aria-label={copy.personalizationKicker}>
                  {KOKO_THEMES.map((theme) => {
                    const selected = theme.id === activeTheme.id
                    return (
                      <button
                        key={theme.id}
                        type="button"
                        aria-label={theme.name[locale]}
                        aria-pressed={selected}
                        onClick={() => setSelectedThemeId(theme.id)}
                        style={{ backgroundColor: theme.swatch }}
                        className={`h-7 w-7 rounded-full transition-transform ${
                          selected
                            ? previewDark
                              ? 'scale-110 ring-2 ring-stone-100 ring-offset-2 ring-offset-stone-950'
                              : 'scale-110 ring-2 ring-stone-900 ring-offset-2 ring-offset-white'
                            : 'opacity-85 hover:opacity-100'
                        }`}
                      />
                    )
                  })}
                </div>

                <div className="ml-auto flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    aria-pressed={previewDark}
                    onClick={() => setPreviewDark((prev) => !prev)}
                    className={`inline-flex min-h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-bold ${
                      previewDark
                        ? 'border-stone-700 bg-stone-900 text-stone-200'
                        : 'border-stone-200 bg-stone-50 text-stone-700'
                    }`}
                  >
                    {previewDark ? <Moon className="h-3.5 w-3.5" aria-hidden="true" /> : <Sun className="h-3.5 w-3.5" aria-hidden="true" />}
                    <span>{previewDark ? copy.darkLabel : copy.lightLabel}</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={showHoliday}
                    onClick={() => setShowHoliday((prev) => !prev)}
                    style={
                      showHoliday
                        ? {
                            backgroundColor: previewDark ? activeTheme.darkSoftBg : activeTheme.softBg,
                            borderColor: activeTheme.softBorder,
                            color: previewDark ? activeTheme.darkSoftText : activeTheme.softText,
                          }
                        : undefined
                    }
                    className={`min-h-8 rounded-lg border px-2.5 text-xs font-bold ${
                      showHoliday
                        ? ''
                        : previewDark
                          ? 'border-stone-700 bg-stone-900 text-stone-400'
                          : 'border-stone-200 bg-stone-50 text-stone-500'
                    }`}
                  >
                    {copy.holidayToggle}
                  </button>
                  <button
                    type="button"
                    aria-pressed={showLunar}
                    onClick={() => setShowLunar((prev) => !prev)}
                    style={
                      showLunar
                        ? {
                            backgroundColor: previewDark ? activeTheme.darkSoftBg : activeTheme.softBg,
                            borderColor: activeTheme.softBorder,
                            color: previewDark ? activeTheme.darkSoftText : activeTheme.softText,
                          }
                        : undefined
                    }
                    className={`min-h-8 rounded-lg border px-2.5 text-xs font-bold ${
                      showLunar
                        ? ''
                        : previewDark
                          ? 'border-stone-700 bg-stone-900 text-stone-400'
                          : 'border-stone-200 bg-stone-50 text-stone-500'
                    }`}
                  >
                    {copy.lunarToggle}
                  </button>
                </div>
              </div>

              {/* Dynamic Accent & Holiday/Lunar Sample Strip */}
              <div
                style={{
                  backgroundColor: previewDark ? activeTheme.darkSoftBg : activeTheme.softBg,
                  borderColor: previewDark ? 'rgba(255,255,255,0.12)' : activeTheme.softBorder,
                }}
                className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span
                    style={{ backgroundColor: activeTheme.swatch }}
                    className="rounded-md px-2 py-0.5 text-[11px] font-bold text-white"
                  >
                    {activeTheme.name[locale]}
                  </span>
                  {showHoliday && (
                    <span className={previewDark ? 'font-bold text-stone-100' : 'font-bold text-stone-800'}>
                      {copy.previewSampleHoliday}
                    </span>
                  )}
                </div>
                {showLunar && (
                  <span
                    style={{ color: previewDark ? activeTheme.darkSoftText : activeTheme.softText }}
                    className="font-bold tabular-nums"
                  >
                    {copy.previewSampleLunar}
                  </span>
                )}
              </div>

              {/* Push Cards */}
              <div className="grid gap-2.5 sm:grid-cols-2">
                {copy.pushCards.map((card) => (
                  <div
                    key={card.title}
                    className={`rounded-xl border p-3.5 ${
                      previewDark
                        ? 'border-stone-800 bg-stone-900'
                        : 'border-stone-200 bg-stone-50'
                    }`}
                  >
                    <div className="mb-1.5 flex items-center gap-1.5">
                      <Bell
                        className="h-3.5 w-3.5 shrink-0"
                        style={{ color: activeTheme.swatch }}
                        aria-hidden="true"
                      />
                      <strong className="text-xs font-bold">{card.title}</strong>
                    </div>
                    <p
                      className={`text-xs leading-relaxed ${
                        previewDark ? 'text-stone-400' : 'text-stone-600'
                      }`}
                    >
                      {card.body}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Section 3: Architecture & Trust (Summary + Collapsible Engineering Notes) */}
        <section id="architecture" aria-labelledby="arch-title" className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16">
          <p className="mb-2 text-xs font-extrabold tracking-wide text-orange-600 dark:text-orange-400">
            {copy.archKicker}
          </p>
          <h2 id="arch-title" className="mb-6 text-2xl font-extrabold tracking-tight text-stone-900 dark:text-stone-50 sm:text-3xl">
            {copy.archHeading}
          </h2>

          {/* 3-Step Flow */}
          <div className="mb-4 grid gap-3 md:grid-cols-[1fr_auto_1fr_auto_1fr] md:items-center">
            {copy.flowSteps.map((step, index) => (
              <div key={step.step} className="contents">
                <div className="rounded-2xl border border-stone-200 bg-white p-4 dark:border-stone-800 dark:bg-stone-900">
                  <span className="text-[11px] font-extrabold text-orange-600 dark:text-orange-400">
                    {step.step}
                  </span>
                  <h3 className="mt-0.5 text-sm font-bold text-stone-900 dark:text-stone-100">
                    {step.title}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-stone-600 dark:text-stone-400">
                    {step.body}
                  </p>
                </div>
                {index < copy.flowSteps.length - 1 && (
                  <div className="hidden justify-center text-stone-400 md:flex" aria-hidden="true">
                    <ArrowRight className="h-4 w-4" />
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* 4 Summary Cards */}
          <div className="mb-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {copy.archCards.map((card) => (
              <div
                key={card.title}
                className="rounded-2xl border border-stone-200 bg-white p-4 dark:border-stone-800 dark:bg-stone-900"
              >
                <h3 className="mb-1.5 text-sm font-bold text-stone-900 dark:text-stone-100">
                  {card.title}
                </h3>
                <p className="text-xs leading-relaxed text-stone-600 dark:text-stone-400">
                  {card.body}
                </p>
              </div>
            ))}
          </div>

          {/* Collapsible Engineering Notes */}
          <div className="divide-y divide-stone-200 border-y border-stone-200 dark:divide-stone-800 dark:border-stone-800">
            {copy.engineeringNotes.map((note) => (
              <details key={note.title} className="group py-3">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-bold text-stone-800 dark:text-stone-100 [&::-webkit-details-marker]:hidden">
                  <span>{note.title}</span>
                  <span
                    className="shrink-0 text-lg font-bold text-orange-600 transition-transform group-open:rotate-45 dark:text-orange-400"
                    aria-hidden="true"
                  >
                    +
                  </span>
                </summary>
                <p className="pt-2 pb-1 text-xs leading-relaxed text-stone-600 dark:text-stone-300 sm:text-sm">
                  {note.body}
                </p>
              </details>
            ))}
          </div>
        </section>
      </main>

      {/* Section 4: Footer CTA */}
      <footer className="border-t border-stone-200 bg-stone-100/70 py-8 dark:border-stone-800 dark:bg-stone-900/60">
        <div className="mx-auto flex max-w-6xl flex-col justify-between gap-5 px-4 sm:px-6 md:flex-row md:items-center">
          <div>
            <p className="text-sm font-bold text-stone-900 dark:text-stone-100">
              {copy.footerTitle}
            </p>
            <p className="mt-1 text-xs text-stone-600 dark:text-stone-400">
              {copy.footerBody}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/login"
              prefetch={false}
              className="inline-flex min-h-11 items-center justify-center rounded-xl bg-orange-600 px-4 text-xs font-bold text-white transition-colors hover:bg-orange-700 dark:bg-orange-500 dark:text-stone-950 dark:hover:bg-orange-400"
            >
              {copy.loginLink}
            </Link>
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-stone-300 bg-white px-4 text-xs font-bold text-stone-800 transition-colors hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-100 dark:hover:bg-stone-800"
            >
              <span>{copy.githubLink}</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
            <div className="flex items-center gap-3 pl-1 text-xs text-stone-500 dark:text-stone-400">
              <Link href="/privacy" prefetch={false} className="underline underline-offset-4 hover:text-stone-800 dark:hover:text-stone-200">
                {copy.privacyLink}
              </Link>
              <Link href="/terms" prefetch={false} className="underline underline-offset-4 hover:text-stone-800 dark:hover:text-stone-200">
                {copy.termsLink}
              </Link>
            </div>
          </div>
        </div>
      </footer>
    </div>
  )
}
