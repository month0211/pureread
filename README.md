# PureRead（輕閱）

極簡、離線優先的手機中文小說閱讀器 PWA（支援本地 `.txt` 與 `.epub`）。

## 核心功能

- **零掉頁斷點保護**：翻頁、滑動靜止與切換 App（`visibilitychange` / `pagehide`）即時同步寫入精確章節與字元偏移。
- **4 格閱讀模式**：`上下滑動 ↔ 左右點擊` × `橫排 ↔ 直排 (vertical-rl)` 自由切換，直排自動反轉左右點擊與動態防切字遮罩。
- **即時簡轉繁與排版淨化**：支援 `原字 / 繁體 / 台灣詞 (OpenCC)` 與直角引號 `「」` 轉換，離線完整可用。
- **極淨毛玻璃介面**：全螢幕閱讀畫布、4 格快速配方釘選、即時預覽詳細設定與 `#recipe=` 配方網址分享。
- **本地檔案匯入**：支援 `.txt`（UTF-8 / GB18030 / Big5 自動偵測與手動切換、自動分章）與 `.epub`（EPUB 2/3 目錄解析、防 XSS 純文字抽取）。

## 本地開發與測試

```bash
npm install
npm run dev        # 啟動開發伺服器
npm run typecheck  # TypeScript 型別檢查
npm test           # Vitest 單元測試
npm run test:e2e   # Playwright 手機 E2E 測試
npm run build      # 建置 PWA 成品至 dist/
```

## 部署至 Netlify

專案已內建 `netlify.toml` 與 `public/_headers`、`public/_redirects`：

- **Build command**: `npm run build`
- **Publish directory**: `dist`
