import { describe, it, expect } from 'vitest'
import {
  buildSyncActions, buildSyncPlan, findCampsite, sameCampsiteName, type SyncCampsite, type SyncLocalTrip,
} from './campGroupSync'
import type { CampGroupTrip } from '../types/campGroup'

const src = (id: string, start: string, end: string, name: string, o: Partial<CampGroupTrip['campsite']> = {}): CampGroupTrip => ({
  id, title: `${name}團`, start_date: start, end_date: end,
  campsite: { name, address: null, city: null, district: null, lat: null, lon: null, ...o },
})
const local = (id: number, date: string, days: number, name: string, o: Partial<SyncLocalTrip> = {}): SyncLocalTrip => ({
  id, trip_date: date, duration_days: days, campsite_name: name, campsite_id: null, status: 'planning',
  merged_into_id: null, camp_group_trip_id: null, campsites: null, ...o,
})
const site = (id: number, name: string, o: Partial<SyncCampsite> = {}): SyncCampsite => ({
  id, name, city: null, district: null, latitude: null, longitude: null, altitude: null, ...o,
})
const owner = { userId: 'tony', familyId: 'fam' }
const maple = src('a', '2026-11-14', '2026-11-15', '楓林谷')
const pick = (selected: string[] = [], duplicates = {}) => ({ selected: new Set(selected), duplicates })

describe('buildSyncPlan', () => {
  it('同步過一次後再按，不會重複新增', () => {
    const plan1 = buildSyncPlan([maple], [], [])
    const [a] = buildSyncActions(plan1, pick(['a']), owner)
    if (a?.kind !== 'create') throw new Error('expected create')
    expect(a.data).toMatchObject({ trip_date: '2026-11-14', duration_days: 2, camp_group_trip_id: 'a', user_id: 'tony', family_id: 'fam' })
    const saved = local(1, a.data.trip_date, a.data.duration_days, a.data.campsite_name, { camp_group_trip_id: 'a' })
    const plan2 = buildSyncPlan([maple], [saved], [])
    expect(plan2.unchanged).toHaveLength(1)
    expect([plan2.added, plan2.changed, plan2.duplicates].flat()).toEqual([])
  })

  it('新增的行程不能讓還沒去的營區變成「去過」', () => {
    // isVisitedTrip 把 booked／completed 直接當去過
    const [a] = buildSyncActions(buildSyncPlan([maple], [], []), pick(['a']), owner)
    expect(a).toMatchObject({ data: { status: 'planning' } })
  })

  it('手動建過的行程列為疑似重複，沒選之前什麼都不寫', () => {
    const plan = buildSyncPlan([maple], [local(1, '2026-11-14', 2, '楓林谷露營區')], [])
    expect(plan.added).toEqual([])
    expect(plan.duplicates[0]!.candidates).toMatchObject([{ local: { id: 1 }, sameName: true }])
    expect(buildSyncActions(plan, pick(), owner)).toEqual([])
    expect(buildSyncActions(plan, pick([], { a: 1 }), owner)).toEqual([{ kind: 'link', label: '楓林谷團', tripId: 1, sourceId: 'a', from: null }])
    expect(buildSyncActions(plan, pick([], { a: 'new' }), owner)).toMatchObject([{ kind: 'create' }])
  })

  it('只碰到一天也算重疊，隔天才開始就不算', () => {
    expect(buildSyncPlan([maple], [local(1, '2026-11-15', 1, '楓林谷')], []).duplicates).toHaveLength(1)
    expect(buildSyncPlan([maple], [local(1, '2026-11-16', 2, '楓林谷')], []).added).toHaveLength(1)
  })

  it('日期重疊但名稱不同：照樣問，並標明名稱不同', () => {
    const plan = buildSyncPlan([maple], [local(1, '2026-11-14', 2, '逗點')], [])
    expect(plan.duplicates[0]!.candidates[0]!.sameName).toBe(false)
  })

  it('同一筆本地行程不能連到兩個團', () => {
    const plan = buildSyncPlan([maple, { ...maple, id: 'b' }], [local(1, '2026-11-14', 2, '楓林谷')], [])
    expect(() => buildSyncActions(plan, pick([], { a: 1, b: 1 }), owner)).toThrow()
  })

  it('只改日期時只寫日期與天數；營區欄位和使用者填的東西都不送', () => {
    // 多送任何欄位都可能蓋掉 Tony 寫的心得、花費、海拔
    const plan = buildSyncPlan([maple], [local(1, '2026-11-21', 3, '楓林谷', { camp_group_trip_id: 'a' })], [])
    expect(plan.changed[0]!.patch).toEqual({ trip_date: '2026-11-14', duration_days: 2 })
  })

  it('換營區時整組營區欄位一起換，不留下舊營區的 id、座標、海拔', () => {
    const plan = buildSyncPlan([maple], [local(1, '2026-11-14', 2, '逗點', { camp_group_trip_id: 'a', campsite_id: 9 })], [])
    expect(plan.changed[0]!.patch).toEqual({
      campsite_id: null, campsite_name: '楓林谷', location: '', latitude: null, longitude: null, altitude: null,
    })
  })

  it('來源消失只列提示，不產生任何動作', () => {
    const plan = buildSyncPlan([], [local(1, '2026-11-14', 2, '楓林谷', { camp_group_trip_id: 'a' })], [])
    expect(plan.missing.map((t) => t.id)).toEqual([1])
    expect(buildSyncActions(plan, pick(['a']), owner)).toEqual([])
  })

  it('對應過的行程被合併後，改看留下的那筆，不再新增', () => {
    const plan = buildSyncPlan([maple], [
      local(1, '2026-11-14', 2, '楓林谷', { camp_group_trip_id: 'a', merged_into_id: 2 }),
      local(2, '2026-11-14', 2, '楓林谷'),
    ], [])
    expect(plan.unchanged[0]!.local.id).toBe(2)
    expect(plan.duplicates).toEqual([])
  })
})

describe('審查抓到的情況', () => {
  it('團主刪掉重開同一團：列為疑似重複、可以改連，不會預設新增第二筆', () => {
    const plan = buildSyncPlan([{ ...maple, id: 'b' }], [local(1, '2026-11-14', 2, '楓林谷', { camp_group_trip_id: 'a' })], [])
    expect(plan.added).toEqual([])
    expect(buildSyncActions(plan, pick([], { b: 1 }), owner)).toMatchObject([{ kind: 'link', tripId: 1, sourceId: 'b', from: 'a' }])
  })
  it('合併兩次以上也要找到最後留下的那筆，否則會改到看不見的行程', () => {
    const plan = buildSyncPlan([maple], [
      local(1, '2026-11-14', 2, '楓林谷', { camp_group_trip_id: 'a', merged_into_id: 2 }),
      local(2, '2026-11-14', 2, '楓林谷', { merged_into_id: 3 }),
      local(3, '2026-11-21', 2, '楓林谷'),
    ], [])
    expect(plan.changed).toMatchObject([{ kind: 'date', local: { id: 3 } }])
  })
  it('本地已連圖鑑、來源對不到圖鑑時不預選，避免清掉正確的營區；日期可以單獨更新', () => {
    const plan = buildSyncPlan([maple], [local(1, '2026-11-21', 2, '逗點', { camp_group_trip_id: 'a', campsite_id: 9 })], [])
    expect(plan.changed).toMatchObject([{ kind: 'date', sure: true }, { kind: 'campsite', sure: false }])
    expect(buildSyncActions(plan, pick(['a:date']), owner)).toMatchObject([{ data: { trip_date: '2026-11-14', duration_days: 2 } }])
  })
  it('名稱互相包含但不相同：要列出來，不能當成沒有變化', () => {
    const plan = buildSyncPlan([src('a', '2026-11-14', '2026-11-15', '皇后鎮森林')], [local(1, '2026-11-14', 2, '森林', { camp_group_trip_id: 'a' })], [])
    expect(plan.unchanged).toEqual([])
    expect(plan.changed).toMatchObject([{ kind: 'campsite', sure: false }])
  })
})

describe('營區對應', () => {
  it('兩個字的不同營區不能被當成同一個', () => {
    // isNameSimilar 容許差兩個字，「逗點」和「尖石」會被判成相似
    expect(sameCampsiteName('逗點', '尖石')).toBe(false)
    expect(sameCampsiteName('皇后鎮森林', '皇后鎮森林露營區（三峽店）')).toBe(true)
  })
  it('用座標找到圖鑑裡的營區', () => {
    const s = src('a', '2026-11-14', '2026-11-15', '楓林谷', { lat: 24.5, lon: 121.1 })
    expect(findCampsite(s, [site(3, '楓林谷露營區', { latitude: 24.5005, longitude: 121.1 })])?.id).toBe(3)
  })
  it('不只一個可能就不猜；同名但縣市不同也不連', () => {
    expect(findCampsite(maple, [site(1, '楓林谷'), site(2, '楓林谷露營區')])).toBeNull()
    expect(findCampsite(src('a', '2026-11-14', '2026-11-15', '楓林谷', { city: '苗栗縣' }), [site(1, '楓林谷', { city: '南投縣' })])).toBeNull()
  })
})
