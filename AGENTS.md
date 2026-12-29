# camping-life（搭帳日誌）

開發照 personal-project-development 流程，工作狀態看 `BOARD.md`。

## 團隊設定
- 正式站：https://camping-life-wang-family.vercel.app ，合併進 `main` 後由 Vercel 自動部署。
- 資料庫：Supabase 專案「camping」。登入帳號見 `~/.claude/docs/accounts.md`（跟其他私人專案不同帳號）。
- 環境變數：名稱列在 `.env.example`，值在 Vercel 專案設定和本機 `.env.local`。這個 repo 是公開的，帳號 id、email、密鑰都不能寫進來。
- 資料庫改動：SQL 放 `supabase/migrations/`（附 rollback），先跑 `npx tsx scripts/backup/backup-all.ts`，再由 Tony 貼進 Supabase SQL Editor，之後跑 `npm run db:types`。
- 真實資料：`camping_trips`、`trip_photos`、`calendar_events`、`family_lists` 都是家人在用的，QA 只能看、不能改。
- QA 測試帳號：還沒有（Supabase 已關閉註冊）。目前用假資料在本機驗，正式站由 Tony 確認。
- 截圖存 `qa/`，不放真實資料。
- 設計規範：還沒有獨立文件，照現有畫面（`src/style.css` 的 primary／surface 色、圓角卡片、底部面板）。
- 與 camp-group 隔離：只由 `api/camp-group-trips.ts` 在伺服器端帶密鑰讀取，camp-group 不持有這邊的任何憑證。

## 本機
- 用 Node 22（`.nvmrc`）。檢查：`npm run typecheck`、`npm test`、`npm run build`。
