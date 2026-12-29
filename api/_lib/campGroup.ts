import type { CampGroupTrip } from '../../src/types/campGroup.js'
import { HttpError, json } from './http.js'

// 介面說明：camp-group repo 的 docs/trip-sync-api.md
const RPC_NAME = 'sync_trips'
const SECRET_PARAM = 'p_key'
const TIMEOUT_MS = 10000

export interface CampGroupEnv {
  allowedUserId?: string
  url?: string
  anonKey?: string
  secret?: string
}

export const readCampGroupEnv = (env: Record<string, string | undefined> = process.env): CampGroupEnv => ({
  allowedUserId: env.CAMP_GROUP_SYNC_USER_ID,
  url: env.CAMP_GROUP_SUPABASE_URL,
  anonKey: env.CAMP_GROUP_SUPABASE_ANON_KEY,
  secret: env.CAMP_GROUP_SYNC_SECRET,
})

// 沒設定允許的帳號時一律不放行
export const isSyncOwner = (userId: string, env: CampGroupEnv): boolean =>
  !!env.allowedUserId && userId === env.allowedUserId

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const isYmd = (v: unknown): v is string => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

// 逐欄挑出需要的欄位：來源就算多傳了別的資料，也不會流到前端。
// 任何一筆格式不對就整批拒絕；默默丟掉一筆會讓它在預覽裡被誤報成「來源已經沒有」
export function parseCampGroupTrips(raw: unknown): CampGroupTrip[] {
  if (!Array.isArray(raw)) throw new Error('camp-group: response is not an array')
  const trips = raw.map((r, i): CampGroupTrip => {
    const c = r?.campsite
    const name = text(c?.name)
    if (
      typeof r?.id !== 'string' || !UUID.test(r.id) ||
      !isYmd(r.start_date) || !isYmd(r.end_date) || r.end_date < r.start_date || !name
    ) {
      throw new Error(`camp-group: invalid trip at index ${i}`)
    }
    return {
      id: r.id.toLowerCase(),
      title: text(r.title) ?? name,
      start_date: r.start_date,
      end_date: r.end_date,
      campsite: {
        name, address: text(c.address), city: text(c.city), district: text(c.district), lat: num(c.lat), lon: num(c.lon),
      },
    }
  })
  if (new Set(trips.map((t) => t.id)).size !== trips.length) throw new Error('camp-group: duplicate trip id')
  return trips
}

export async function campGroupTrips(
  req: Request,
  userId: string,
  env: CampGroupEnv,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const allowed = isSyncOwner(userId, env)
  const body = (await req.json().catch(() => null)) as { check?: unknown } | null
  // 前端用來決定要不要顯示按鈕；不碰 camp-group
  if (body?.check === true) return json(200, { allowed })
  if (!allowed) throw new HttpError(403, 'Forbidden')
  if (!env.url || !env.anonKey || !env.secret) throw new HttpError(503, '團露同步還沒設定好環境變數')

  let res: Response
  try {
    // 用 POST 帶密鑰，不放網址，避免留在存取紀錄
    res = await fetchImpl(`${env.url.replace(/\/+$/, '')}/rest/v1/rpc/${RPC_NAME}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: env.anonKey },
      body: JSON.stringify({ [SECRET_PARAM]: env.secret }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (e) {
    console.error('camp-group: fetch failed', e instanceof Error ? e.name : 'unknown')
    throw new HttpError(502, '連不上團露網站，請稍後再試')
  }
  // 只有 200 且內容是陣列才算成功；其他都不能當成「沒有團」
  if (res.status !== 200) {
    // 只記狀態碼，不記回應內容
    console.error('camp-group: rpc status', res.status)
    throw new HttpError(502, '團露網站拒絕或暫時無法回應')
  }
  try {
    return json(200, { trips: parseCampGroupTrips(await res.json()) })
  } catch (e) {
    console.error(e instanceof SyntaxError ? 'camp-group: invalid json' : e)
    throw new HttpError(502, '團露網站回傳的資料格式不對')
  }
}
