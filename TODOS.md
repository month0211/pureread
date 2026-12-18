# TODOS — PureRead

## V1.5

### iOS Safari Progress / Bookmark / Preset JSON Backup & Restore
- **What:** Export/import a compact `< 50 KB` JSON snapshot of `progress`, `bookmarks`, and `presets` (excluding raw book text) from the bottom of `SettingsDrawer`.
- **Why:** Protects heavy iOS Safari users against potential inactive web-storage eviction or device migration without requiring cloud accounts.
- **Pros:** Zero-account portability and recovery across devices.
- **Cons:** Adds one extra action row inside `SettingsDrawer`.
- **Context:** V1 relies on PWA installation + silent `navigator.storage.persist()` on first import to preserve Variant B's ultra-clean settings aesthetic; start in `src/core/store.ts` (`exportStateJson` / `importStateJson`) and `src/ui/SettingsDrawer.tsx`.
- **Depends on / blocked by:** V1 `src/core/store.ts` schema stabilized (`T3`).

### Text-Layer PDF Extraction & Reflow (`BookParser` extension)
- **What:** Optional `pdf.js` Worker parser extracting text layers from text-based novel PDFs, stripping repeated running headers/footers and hard line breaks into canonical `Chapter.blocks`.
- **Why:** Lets users read text-based novel PDFs with the same zero-rollback, OpenCC, and vertical/horizontal typography engine without bloating V1.
- **Context:** Plugs into `src/core/ingest.ts` behind the unified `ParsedBook` output contract.

### QR Code Generation/Scanning for Typography Recipes & Local Font Upload
- **What:** Add offline QR export/scan alongside `#recipe=` URLs, plus optional local `.woff2`/`.ttf` font storage in IndexedDB with fallback font handling.
- **Why:** Deferred from V1 to avoid multi-MB iOS quota pressure and missing-font recipe breaks.

## V2

### Capacitor Native Android APK & Clean Public Web Reader View (`BookSource`)
- **What:** Wrap the same Web/PWA core in Capacitor for Android `.apk` releases (file-open Intents, volume-key page turn, CORS-free on-demand public web chapter Reader View).
- **Why:** Unlocks native Android ergonomics and CORS-free public web reading without rewriting the reading engine.
