import { readLatestMigrationMatching } from '@/test-utils/migrations'

const createSql = readLatestMigrationMatching(
  /create or replace function create_recurring_series_authorized\(/i
)
const convertSql = readLatestMigrationMatching(
  /create or replace function convert_event_to_recurring_series_authorized\(/i
)
const splitSql = readLatestMigrationMatching(
  /create or replace function split_recurring_series_following_authorized\(/i
)

describe('yearly recurrence 20y migration', () => {
  it('세 함수 모두 매년 20년 상한/기본 기간과 그 외 2년/1년을 사용한다', () => {
    for (const sql of [createSql, convertSql, splitSql]) {
      expect(sql).toContain("THEN INTERVAL '20 years' ELSE INTERVAL '1 year'")
      expect(sql).toContain("THEN INTERVAL '20 years' ELSE INTERVAL '2 years'")
    }
  })

  it('변환 경로는 매년 종료일 상한을 20년으로 검증한다', () => {
    expect(convertSql).toContain(
      "p_end_date > (p_local_start_date + (CASE WHEN p_freq = 'yearly' THEN INTERVAL '20 years'"
    )
    expect(convertSql).toContain("RAISE EXCEPTION 'invalid_end_date'")
  })

  it('매월 발생일은 말일로 clamp하고 짧은 달을 건너뛰지 않는다', () => {
    for (const sql of [createSql, convertSql, splitSql]) {
      expect(sql).toContain("INTERVAL '1 month' - INTERVAL '1 day'")
      expect(sql).not.toContain('EXTRACT(MONTH FROM v_occ) = EXTRACT(MONTH FROM')
      expect(sql).not.toContain('EXTRACT(MONTH FROM v_occurrence) = EXTRACT(MONTH FROM')
    }
  })

  it('매년 발생일은 시작일 anchor 기준으로 생성한다', () => {
    expect(createSql).toContain("(v_start_date + (v_step * p_interval || ' years')::INTERVAL)::date")
    expect(convertSql).toContain("(p_local_start_date + (v_step * p_interval || ' years')::interval)::date")
    expect(splitSql).toContain("(v_start_date + (v_step * v_interval || ' years')::INTERVAL)::date")
  })

  it('convert/split 실행 권한을 닫고 service role만 허용한다', () => {
    for (const sql of [convertSql, splitSql]) {
      expect(sql).toContain('FROM public, anon, authenticated')
      expect(sql).toContain('TO service_role')
    }
  })
})
