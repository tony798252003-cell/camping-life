import { supabase } from '../../lib/supabase'
import { tripScopeFilter } from '../../utils/familyJourney'
import type { SyncAction, SyncCampsite, SyncLocalTrip } from '../../utils/campGroupSync'

export const campGroupSyncQueries = {
  // 含已合併的列：對應紀錄可能留在被合併的那筆上，漏掉會重複新增
  async listLocalTrips(userId: string, familyId: string | null): Promise<SyncLocalTrip[]> {
    const { data, error } = await supabase
      .from('camping_trips')
      .select('id,trip_date,duration_days,campsite_id,campsite_name,status,merged_into_id,camp_group_trip_id,campsites(name)')
      .or(tripScopeFilter(userId, familyId))
    if (error) throw error
    return data as unknown as SyncLocalTrip[]
  },

  async listCampsites(): Promise<SyncCampsite[]> {
    const { data, error } = await supabase
      .from('campsites')
      .select('id,name,city,district,latitude,longitude,altitude,merged_into_id')
      .is('merged_into_id', null)
      .limit(5000)
    if (error) throw error
    return data
  },

  // .single()：RLS 擋下或那筆已不在時是更新 0 筆、不會報錯，要求剛好一筆才算成功
  async apply(action: SyncAction): Promise<void> {
    const table = supabase.from('camping_trips')
    // 連結時確認對應關係還跟預覽時一樣，避免蓋掉別台裝置剛連好的
    const link = (a: Extract<SyncAction, { kind: 'link' }>) => {
      const q = table.update({ camp_group_trip_id: a.sourceId }).eq('id', a.tripId)
      return a.from === null ? q.is('camp_group_trip_id', null) : q.eq('camp_group_trip_id', a.from)
    }
    const query =
      action.kind === 'create' ? table.insert([action.data])
        : action.kind === 'update' ? table.update(action.data).eq('id', action.tripId)
          : link(action)
    const { error } = await query.select('id').single()
    if (error) throw error
  },
}
