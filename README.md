# 殺氣 · 偽3D格擋對戰

像素風偽 3D 一對一格擋對戰遊戲。單機可以和四種難度的機器人訓練，登入後可以開房間和朋友連線對戰。

## 結構
- `public/index.html`：遊戲畫面（渲染、介面、音效、登入與大廳）
- `public/sim.js`：共用戰鬥邏輯，瀏覽器和伺服器跑同一份
- `server.js`：Node 伺服器，提供網頁、WebSocket 房間，並由伺服器統一判定戰鬥（含格擋延遲寬限）
- `supabase/schema.sql`：Supabase 資料表與權限

## 環境變數（Render）
| 名稱 | 說明 |
|---|---|
| `SUPABASE_URL` | Supabase 專案網址 |
| `SUPABASE_ANON_KEY` | 公開金鑰（publishable / anon） |
| `SUPABASE_SECRET_KEY` | 秘密金鑰，只用來寫入戰績，不要公開 |

本機測試：`npm install && npm start`，不設 Supabase 變數時會以訪客模式運作。
