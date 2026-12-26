import type { Metadata } from 'next'
import { AboutPage } from './AboutPage'
import { aboutCopy } from './about-copy'

export const metadata: Metadata = {
  title: aboutCopy.ko.title,
  description: aboutCopy.ko.description,
  keywords: [
    'Koko',
    '가족 캘린더',
    '가족 공유 일정',
    '가족 리마인더',
    '체크리스트',
    '패밀리 허브',
    'PWA',
  ],
}

export default function Page() {
  return <AboutPage />
}
