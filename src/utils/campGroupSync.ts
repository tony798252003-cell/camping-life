// 團露同步的比對（純函式）：只決定「預覽要列什麼、確認後寫哪些欄位」，不碰網路與資料庫。
import type { CampGroupTrip } from '../types/campGroup'
import type { NewCampingTrip } from '../types/database'
import { matchCampsite, normalizeCampsiteName, type MatchableCampsite } from './campsiteMatch'
import { diffDays, tripRange } from './dateRange'

export interface SyncLocalTrip {
  id: number
  trip_date: string
  duration_days: number | null
  campsite_id: number | null
  campsite_name: string | null
  status: string | null
  merged_into_id: number | null
  camp_group_trip_id: string | null
  campsites: { name: string } | null
}

export type SyncCampsite = MatchableCampsite & { city: string | null; altitude: number | null }

// 同步唯一會更新的欄位；心得、評分、花費、裝備、照片、備註都不在裡面
export type SyncPatch = Partial<Pick<NewCampingTrip,
  'trip_date' | 'duration_days' | 'campsite_name' | 'campsite_id' | 'location' | 'latitude' | 'longitude' | 'altitude'>>

export interface NewItem { source: CampGroupTrip; campsite: SyncCampsite | null }
export interface ChangedItem {
  key: string // 日期和營區分開勾選：想改日期時不必連營區一起換
  kind: 'date' | 'campsite'
  source: CampGroupTrip
  local: SyncLocalTrip
  campsite: SyncCampsite | null
  sure: boolean // false：可能只是名稱寫法不同，預設不勾
  patch: SyncPatch
}
export interface DuplicateItem {
  source: CampGroupTrip
  campsite: SyncCampsite | null
  candidates: { local: SyncLocalTrip; sameName: boolean }[]
}
export interface SyncPlan {
  added: NewItem[]
  changed: ChangedItem[]
  duplicates: DuplicateItem[]
  unchanged: { source: CampGroupTrip; local: SyncLocalTrip }[]
  missing: SyncLocalTrip[] // 以前同步過、現在來源沒有回傳：只提示，不刪
}

export const localCampsiteName = (t: SyncLocalTrip): string => t.campsites?.name || t.campsite_name || '未命名營區'
export const sourceDays = (s: CampGroupTrip): number => diffDays(s.start_date, s.end_date) + 1

// campsiteMatch 的 isNameSimilar 容許差兩個字，只適合已知距離很近的營區；
// 這裡沒有距離可以把關（「逗點」和「尖石」也只差兩個字），所以只收相同或互相包含
export function sameCampsiteName(a: string, b: string): boolean {
  const x = normalizeCampsiteName(a)
  const y = normalizeCampsiteName(b)
  if (!x || !y) return a.trim() === b.trim()
  if (x === y) return true
  const [short, long] = x.length <= y.length ? [x, y] : [y, x]
  return short.length >= 2 && long.includes(short)
}

// 找圖鑑裡的同一個營區；不只一個可能時不猜，留空由 Tony 自己選
export function findCampsite(source: CampGroupTrip, campsites: SyncCampsite[]): SyncCampsite | null {
  const c = source.campsite
  const hits = matchCampsite(
    { name: c.name, district: c.district, latitude: c.lat, longitude: c.lon },
    campsites,
  ).filter((m) => m.level !== 'nearby' && sameCampsiteName(c.name, m.campsite.name))
  let ids = hits.map((m) => m.campsite.id)
  if (!ids.length) {
    // 來源或圖鑑缺座標／鄉鎮時比不到，退回「名稱完全相同」；兩邊縣市都有而且不同就不算
    const name = normalizeCampsiteName(c.name)
    ids = campsites
      .filter((x) => x.merged_into_id == null && name !== '' && normalizeCampsiteName(x.name) === name)
      .filter((x) => !c.city || !x.city || normalizeCampsiteName(c.city) === normalizeCampsiteName(x.city))
      .map((x) => x.id)
  }
  return ids.length === 1 ? campsites.find((x) => x.id === ids[0]) ?? null : null
}

function campsiteFields(source: CampGroupTrip, campsite: SyncCampsite | null) {
  const c = source.campsite
  const city = campsite?.city ?? c.city
  const district = campsite?.city ? campsite.district : c.district
  return {
    campsite_id: campsite?.id ?? null,
    campsite_name: campsite?.name ?? c.name,
    location: `${city ?? ''}${district ?? ''}`,
    latitude: campsite?.latitude ?? c.lat,
    longitude: campsite?.longitude ?? c.lon,
    altitude: campsite?.altitude ?? null,
  }
}
const dateFields = (source: CampGroupTrip) => ({ trip_date: source.start_date, duration_days: sourceDays(source) })

function isSameCampsite(source: CampGroupTrip, campsite: SyncCampsite | null, local: SyncLocalTrip): boolean {
  if (campsite && local.campsite_id != null) return campsite.id === local.campsite_id
  return sameCampsiteName(source.campsite.name, localCampsiteName(local))
}

// 已經對應的行程要用嚴格比對：互相包含的名稱（「森林」→「皇后鎮森林」）可能是真的換營區，要列出來
function campsiteChange(source: CampGroupTrip, campsite: SyncCampsite | null, local: SyncLocalTrip): 'none' | 'unsure' | 'sure' {
  if (campsite && local.campsite_id != null) return campsite.id === local.campsite_id ? 'none' : 'sure'
  const a = source.campsite.name
  const b = localCampsiteName(local)
  if (a.trim() === b.trim() || (normalizeCampsiteName(a) !== '' && normalizeCampsiteName(a) === normalizeCampsiteName(b))) return 'none'
  // 本地已連到圖鑑、來源卻對不到圖鑑：照單全收會清掉正確的營區連結
  return local.campsite_id != null || sameCampsiteName(a, b) ? 'unsure' : 'sure'
}

export function buildSyncPlan(sources: CampGroupTrip[], allLocals: SyncLocalTrip[], campsites: SyncCampsite[]): SyncPlan {
  const plan: SyncPlan = { added: [], changed: [], duplicates: [], unchanged: [], missing: [] }
  const byId = new Map(allLocals.map((t) => [t.id, t]))
  // 對應過的行程後來被合併進另一筆：改看留下來的那筆，不要再新增一次
  const survivor = (t: SyncLocalTrip) => {
    const seen = new Set<number>()
    let cur = t
    while (cur.merged_into_id != null && !seen.has(cur.id)) {
      seen.add(cur.id)
      const next = byId.get(cur.merged_into_id)
      if (!next) break
      cur = next
    }
    return cur
  }
  const sourceIds = new Set(sources.map((s) => s.id))
  const linked = new Map(allLocals.filter((t) => t.camp_group_trip_id).map((t) => [t.camp_group_trip_id!, t]))
  // 來源團已消失的行程仍可當候選：團主刪掉重開同一團時，要能改連到新的團，而不是再新增一筆
  const linkedIds = new Set([...linked.values()].filter((t) => sourceIds.has(t.camp_group_trip_id!)).map((t) => survivor(t).id))

  for (const source of [...sources].sort((a, b) => a.start_date.localeCompare(b.start_date))) {
    const campsite = findCampsite(source, campsites)
    const hit = linked.get(source.id)
    if (hit) {
      const local = survivor(hit)
      const dateChanged = local.trip_date !== source.start_date || (local.duration_days ?? 1) !== sourceDays(source)
      const place = campsiteChange(source, campsite, local)
      if (!dateChanged && place === 'none') plan.unchanged.push({ source, local })
      const base = { source, local, campsite }
      if (dateChanged) plan.changed.push({ ...base, key: `${source.id}:date`, kind: 'date', sure: true, patch: dateFields(source) })
      if (place !== 'none') {
        plan.changed.push({ ...base, key: `${source.id}:campsite`, kind: 'campsite', sure: place === 'sure', patch: campsiteFields(source, campsite) })
      }
      continue
    }
    const candidates = allLocals
      .filter((t) => t.merged_into_id == null && !linkedIds.has(t.id))
      .filter((t) => {
        const r = tripRange(t.trip_date, t.duration_days)
        return r.start <= source.end_date && r.end >= source.start_date
      })
      .map((local) => ({ local, sameName: isSameCampsite(source, campsite, local) }))
      .sort((a, b) => Number(b.sameName) - Number(a.sameName))
    // 日期重疊但營區名稱不同也列出來：同一段時間不會露兩個地方，多半是名稱寫法不同
    if (candidates.length) plan.duplicates.push({ source, campsite, candidates })
    else plan.added.push({ source, campsite })
  }

  plan.missing = allLocals
    .filter((t) => t.camp_group_trip_id && !sourceIds.has(t.camp_group_trip_id))
    .map(survivor)
  return plan
}

export type DuplicateChoice = 'skip' | 'new' | number // number = 連到哪一筆本地行程

export type SyncAction =
  | { kind: 'create'; label: string; data: NewCampingTrip }
  | { kind: 'update'; label: string; tripId: number; data: SyncPatch }
  | { kind: 'link'; label: string; tripId: number; sourceId: string; from: string | null }

function newTrip(source: CampGroupTrip, campsite: SyncCampsite | null, owner: { userId: string; familyId: string | null }): NewCampingTrip {
  return {
    ...dateFields(source),
    ...campsiteFields(source, campsite),
    camp_group_trip_id: source.id,
    user_id: owner.userId,
    family_id: owner.familyId,
    // 不用 booked／completed：那兩種狀態會讓還沒去的營區被算成「去過」（campsiteFilters.isVisitedTrip）
    status: 'planning',
    cost: 0,
    price: 0,
  }
}

export function buildSyncActions(
  plan: SyncPlan,
  choice: { selected: ReadonlySet<string>; duplicates: Readonly<Record<string, DuplicateChoice>> },
  owner: { userId: string; familyId: string | null },
): SyncAction[] {
  const actions: SyncAction[] = []
  for (const { source, campsite } of plan.added) {
    if (choice.selected.has(source.id)) actions.push({ kind: 'create', label: source.title, data: newTrip(source, campsite, owner) })
  }
  for (const { key, source, local, patch } of plan.changed) {
    if (choice.selected.has(key)) actions.push({ kind: 'update', label: source.title, tripId: local.id, data: patch })
  }
  const used = new Set<number>()
  for (const { source, campsite, candidates } of plan.duplicates) {
    const c = choice.duplicates[source.id] ?? 'skip'
    if (c === 'skip') continue
    if (c === 'new') {
      actions.push({ kind: 'create', label: source.title, data: newTrip(source, campsite, owner) })
      continue
    }
    const target = candidates.find((x) => x.local.id === c)?.local
    if (!target) throw new Error('選到的行程不在候選清單裡')
    if (used.has(c)) throw new Error('同一筆行程不能連到兩個團')
    used.add(c)
    // 只記下對應關係；日期或營區不同的話，連好後會重新比對，列在「有變」讓 Tony 再決定
    actions.push({ kind: 'link', label: source.title, tripId: c, sourceId: source.id, from: target.camp_group_trip_id })
  }
  return actions
}
