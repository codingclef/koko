import { readLatestMigrationMatching } from '@/test-utils/migrations'

// Test the migration that defines lunar recurrence; later consumers reuse it.
const sql = readLatestMigrationMatching(/ADD COLUMN lunar_month int/i)

describe('lunar yearly recurrence migration', () => {
  it('freq CHECK와 음력 기준일 컬럼/정합성 CHECK를 추가한다', () => {
    expect(sql).toContain("'lunar_yearly'")
    expect(sql).toContain('ADD COLUMN lunar_month int')
    expect(sql).toContain('ADD COLUMN lunar_day int')
    expect(sql).toContain('ADD COLUMN lunar_leap boolean')
    expect(sql).toContain('recurrence_rules_lunar_anchor_check')
  })

  it('명시적 날짜 목록을 받는 새 함수 3개를 만든다', () => {
    expect(sql).toContain('CREATE FUNCTION create_lunar_recurring_series_authorized(')
    expect(sql).toContain('CREATE FUNCTION convert_lunar_event_to_recurring_series_authorized(')
    expect(sql).toContain('CREATE FUNCTION split_lunar_recurring_series_following_authorized(')
    expect(sql).toContain('p_occurrence_dates date[]')
  })

  it('기존 양력 생성 함수를 다시 정의하지 않는다', () => {
    expect(sql).not.toContain('CREATE OR REPLACE FUNCTION create_recurring_series_authorized(')
    expect(sql).not.toContain('CREATE OR REPLACE FUNCTION convert_event_to_recurring_series_authorized(')
    expect(sql).not.toContain('CREATE OR REPLACE FUNCTION split_recurring_series_following_authorized(')
  })

  it('날짜 배열을 DB에서도 검증한다', () => {
    expect(sql).toContain("RAISE EXCEPTION 'invalid_occurrence_dates'")
    expect(sql).toContain('cardinality(p_occurrence_dates) > 25')
    expect(sql).toContain("RAISE EXCEPTION 'invalid_lunar_anchor'")
  })

  it('새 함수 실행 권한을 닫고 service role만 허용한다', () => {
    const revokes = sql.match(/FROM public, anon, authenticated/g) ?? []
    const grants = sql.match(/TO service_role/g) ?? []
    expect(revokes).toHaveLength(3)
    expect(grants).toHaveLength(3)
  })
})
