# 台灣國道客運圖鑑｜路線演變與聯合時刻表 (tw-highway-bus-atlas)

## 1. 專案目標與架構
- **部署目標**：GitHub Pages（純前端靜態網站，無後端伺服器）。
- **擴充性設計**：資料結構依「城際走廊（Corridor）」分層（首期為 `tpe-hsz` 台北－新竹，未來可無縫新增 `tpe-txg` 台北－台中等）。
- **核心功能**：
  1. **歷史與現行路網地圖**：顯示現行營運路線（實線）與歷史停駛路線（虛線），支援年份時間軸篩選與新舊路線對比。
  2. **跨業者聯合時刻表**：點選特定站點（如新竹清大站）或方向時，可將多條路線（如 1822、9003、2011）的發車時刻表合併排序，方便比較下一班車。
  3. **極簡日／夜底圖切換**：白底灰階道路（淺色模式）與黑底深灰道路（深色模式），支援自動偵測系統主題與右上角手動切換，側邊欄 UI 同步變色。

## 2. 技術選型
- **前端基礎**：HTML5 + Tailwind CSS (CDN 或 Vite) + Vanilla JS（保持輕量好部署）。
- **地圖引擎**：Leaflet.js（搭配 `Leaflet.PolylineOffset` 處理國道重疊路段平行偏移）。
- **底圖圖磚**：
  - 淺色模式：`CartoDB Positron` (`https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png`)
  - 深色模式：`CartoDB Dark Matter` (`https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png`)

## 3. 預期資料夾結構
- `index.html`：主頁面（桌面版左側控制與時刻表欄＋右側全螢幕地圖；手機版全螢幕地圖＋底部抽屜）。
- `css/` & `js/`：樣式與地圖／時刻表邏輯。
- `data/corridors.json`：走廊清單與預設地圖視野座標。
- `data/tpe-hsz/routes/`：各路線 GeoJSON 檔（包含 `status`、`start_year`、`end_year`、`color` 等屬性）。
- `data/tpe-hsz/stops.json` & `timetables.json`：站點與時刻表資料。
- `scripts/`：本機資料處理腳本（不上傳機密資訊）。

## 4. 開發進度紀錄
- [x] Phase 1：初始化資料夾結構、`.gitignore`、全螢幕地圖與日夜主題切換、2 條測試路線（1822 現行、5500 停駛）。
- [x] Phase 2：加入時間軸年份拉桿、狀態篩選器與路線平行偏移效果。
- [x] Phase 3：實作站點點擊與跨路線「聯合時刻表合併檢視」功能。