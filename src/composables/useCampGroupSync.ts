import { ref } from 'vue'
import { apiPost } from '../services/api'
import { campGroupSyncQueries } from '../services/db/campGroupSync'
import type { CampGroupTrip } from '../types/campGroup'
import { buildSyncPlan, type SyncAction, type SyncPlan } from '../utils/campGroupSync'
import { useAuth } from './useAuth'
import { useUserProfile } from './useUserProfile'

const API = '/api/camp-group-trips'

// 模組層級：同一位使用者只問一次能不能用；換帳號要重問
const allowedUserId = ref<string | null>(null)
const checkedUserId = ref<string | null>(null)

export function useCampGroupSync() {
  const { userId } = useAuth()
  const { userProfile, familyId } = useUserProfile()

  const canSync = () => !!userId() && allowedUserId.value === userId()

  // 只決定要不要顯示按鈕；真正的權限由伺服器在讀取時再驗一次
  const checkAccess = async () => {
    const uid = userId()
    if (!uid || checkedUserId.value === uid) return
    try {
      const { allowed } = await apiPost<{ allowed: boolean }>(API, { check: true })
      checkedUserId.value = uid
      allowedUserId.value = allowed ? uid : null
    } catch (e) {
      console.warn('[useCampGroupSync] access check failed:', e)
    }
  }

  const owner = () => {
    const uid = userId()
    if (!uid) throw new Error('請重新登入')
    // 個人資料沒載到時不能當成「沒有家庭」：會漏看家人建的行程而重複新增，新行程家人也看不到
    if (!userProfile.value) throw new Error('個人資料還沒載入，請重新整理頁面再試')
    return { userId: uid, familyId: familyId() ?? null }
  }

  const loadPlan = async (): Promise<SyncPlan> => {
    const o = owner()
    const [{ trips }, locals, campsites] = await Promise.all([
      apiPost<{ trips: CampGroupTrip[] }>(API, {}),
      campGroupSyncQueries.listLocalTrips(o.userId, o.familyId),
      campGroupSyncQueries.listCampsites(),
    ])
    return buildSyncPlan(trips, locals, campsites)
  }

  // 一筆失敗不影響其他筆，回傳失敗的名稱
  const applyActions = async (actions: SyncAction[]): Promise<string[]> => {
    const failed: string[] = []
    for (const a of actions) {
      try {
        await campGroupSyncQueries.apply(a)
      } catch (e) {
        console.error('[useCampGroupSync] apply error:', e)
        failed.push(a.label)
      }
    }
    return failed
  }

  return { canSync, checkAccess, owner, loadPlan, applyActions }
}
