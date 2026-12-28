-- 20261228000000_trips_camp_group_id.sql
-- 團露同步（2026-12-28 Tony）：記住這筆行程對應 camp-group 的哪一團，再次同步靠它對應，不重複新增。
-- 只存來源的團 id（uuid），不是外鍵：兩個系統的資料庫互相隔離。
-- 使用方式：先跑 `npx tsx scripts/backup/backup-all.ts`（exit 0），再整份貼進 Supabase SQL Editor 執行。
--           只加一個可為 null 的欄位，不改、不刪任何既有資料。
-- 權限：camping_trips 是表層級授權、RLS policy 也不是欄位層級，新欄位自動涵蓋。
-- 套用後：再跑 `npm run db:types`。

begin;

alter table public.camping_trips
  add column camp_group_trip_id uuid null
    constraint camping_trips_camp_group_trip_id_key unique;

commit;

-- ---------------------------------------------------------------------------
-- rollback（使用者手動執行，不會自動跑）：只會失去「對應哪一團」的紀錄，行程本身不受影響
-- ---------------------------------------------------------------------------
-- begin;
-- alter table public.camping_trips drop column if exists camp_group_trip_id;
-- commit;
