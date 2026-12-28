// camp-group（團露網站）傳來的行程基本資料。api/ 與前端共用，必須是純型別。
export interface CampGroupCampsite {
  name: string
  address: string | null
  city: string | null
  district: string | null
  lat: number | null
  lon: number | null
}

export interface CampGroupTrip {
  id: string // 來源團 id（uuid，不會變）
  title: string
  start_date: string // YYYY-MM-DD，頭尾都算
  end_date: string
  campsite: CampGroupCampsite
}
