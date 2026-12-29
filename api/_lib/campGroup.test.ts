import { describe, it, expect, vi } from 'vitest'
import { campGroupTrips, parseCampGroupTrips, type CampGroupEnv } from './campGroup.js'
import { withErrors } from './http.js'

const env: CampGroupEnv = { allowedUserId: 'tony', url: 'https://cg.test/', anonKey: 'anon', secret: 's3cret' }
const row = {
  id: '11111111-1111-4111-8111-111111111111', title: '跨年團', start_date: '2027-01-01', end_date: '2027-01-03',
  campsite: { name: '皇后鎮森林', address: null, city: '新北市', district: '三峽區', lat: 24.9, lon: 121.4 },
}
const ok = (body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }))
const call = (userId: string, body: unknown, e: CampGroupEnv, f: unknown) =>
  withErrors((r) => campGroupTrips(r, userId, e, f as typeof fetch))(
    new Request('http://x/api/camp-group-trips', { method: 'POST', body: JSON.stringify(body) }),
  )

describe('誰能用', () => {
  it('登入的其他人（含家人）拿不到資料，也不會打到 camp-group', async () => {
    // requireUser 只驗「有登入」；家人也有帳號，少了這層就看得到 Tony 的團
    const f = ok([row])
    expect((await call('wife', {}, env, f)).status).toBe(403)
    expect(f).not.toHaveBeenCalled()
  })
  it('沒設定允許的帳號時，誰都不放行', async () => {
    expect((await call('tony', {}, { ...env, allowedUserId: undefined }, ok([row]))).status).toBe(403)
  })
  it('check 只回能不能用，不碰 camp-group', async () => {
    const f = ok([row])
    expect(await (await call('wife', { check: true }, env, f)).json()).toEqual({ allowed: false })
    expect(await (await call('tony', { check: true }, env, f)).json()).toEqual({ allowed: true })
    expect(f).not.toHaveBeenCalled()
  })
})

describe('資料邊界', () => {
  it('來源多傳的欄位（名單、連結）不會流到前端', async () => {
    const f = ok([{ ...row, token: 'T', families: ['x'], campsite: { ...row.campsite, contact: 'y' } }])
    expect(await (await call('tony', {}, env, f)).json()).toEqual({ trips: [row] })
  })
  it('密鑰放在 body 不放網址；被拒絕時回應不含密鑰或來源訊息', async () => {
    const f = vi.fn(async (_u: string, _i: RequestInit) => new Response('bad s3cret', { status: 401 }))
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await call('tony', {}, env, f)
    expect(res.status).toBe(502)
    expect(await res.text()).not.toContain('s3cret')
    expect(f.mock.calls[0]![0]).not.toContain('s3cret')
    expect(JSON.stringify(log.mock.calls)).not.toContain('s3cret')
    log.mockRestore()
  })
  it('照 CampGroup 定稿呼叫：sync_trips、只帶 p_key（多帶參數會被回 404）', async () => {
    const f = vi.fn(async (_u: string, _i: RequestInit) => new Response('[]', { status: 200 }))
    expect(await (await call('tony', {}, env, f)).json()).toEqual({ trips: [] })
    expect(f.mock.calls[0]![0]).toBe('https://cg.test/rest/v1/rpc/sync_trips')
    expect(JSON.parse(f.mock.calls[0]![1].body as string)).toEqual({ p_key: 's3cret' })
  })
  it('任何一筆壞掉就整批拒絕，不能默默少一筆', () => {
    // 少一筆會被預覽誤報成「來源已經沒有這團」
    expect(() => parseCampGroupTrips([row, { ...row, id: 'x' }])).toThrow()
    expect(() => parseCampGroupTrips([{ ...row, start_date: '2027-02-30' }])).toThrow()
    expect(() => parseCampGroupTrips([{ ...row, end_date: '2026-12-31' }])).toThrow()
    expect(() => parseCampGroupTrips([row, row])).toThrow()
    expect(() => parseCampGroupTrips({ error: 'x' })).toThrow()
  })
  it('缺環境變數回 503，讓 Tony 知道是設定問題', async () => {
    expect((await call('tony', {}, { ...env, secret: undefined }, ok([row]))).status).toBe(503)
  })
})
