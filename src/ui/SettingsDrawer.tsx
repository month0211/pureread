import { useEffect, useState } from 'react';
import type {
  FontFamilyKey,
  ReadingMode,
  S2twMode,
  TypographyRecipe,
  WritingDirection,
} from '../core/types';
import { DEFAULT_PRESETS, RECIPE_BOUNDS, encodeRecipeHash } from '../core/store';
import { fontStackFor, transformBlocks } from '../core/readerEngine';

interface SettingsDrawerProps {
  open: boolean;
  recipe: TypographyRecipe;
  allPresets: TypographyRecipe[];
  readingMode: ReadingMode;
  sampleParagraph: string;
  onClose: () => void;
  onUpdateRecipe: (patch: Partial<TypographyRecipe>) => void;
  onChangeReadingMode: (mode: ReadingMode) => void;
  onSelectPreset: (presetId: string) => void;
  onSaveCustomPreset: (name: string) => void;
  onDeletePreset: (id: string) => void;
  onPinPreset: (id: string, slot: 0 | 1 | 2 | 3) => void;
}

export function SettingsDrawer({
  open,
  recipe,
  allPresets,
  readingMode,
  sampleParagraph,
  onClose,
  onUpdateRecipe,
  onChangeReadingMode,
  onSelectPreset,
  onSaveCustomPreset,
  onDeletePreset,
  onPinPreset,
}: SettingsDrawerProps) {
  const [previewText, setPreviewText] = useState(sampleParagraph);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [savingName, setSavingName] = useState(false);
  const [customName, setCustomName] = useState('');
  const [manageOpen, setManageOpen] = useState(false);

  useEffect(() => {
    let active = true;
    void transformBlocks([{ type: 'p', text: sampleParagraph }], {
      s2twMode: recipe.s2twMode,
      normalizeQuotes: recipe.normalizeQuotes,
    }).then((res) => {
      if (active && res[0]) setPreviewText(res[0].text);
    });
    return () => {
      active = false;
    };
  }, [sampleParagraph, recipe.s2twMode, recipe.normalizeQuotes]);

  if (!open) return null;

  const isVertical = recipe.writingDirection === 'vertical-rl';

  const handleShare = () => {
    const hash = encodeRecipeHash(recipe);
    const full = `${window.location.origin}${window.location.pathname}${hash}`;
    setShareUrl(full);
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(full).catch(() => {});
    }
  };

  return (
    <div
      data-testid="settings-drawer"
      className="fixed inset-0 z-40 flex flex-col bg-[#F5F7FA] text-[#18202C]"
    >
      {/* Top Live Preview Band (Variant B Refined — zero floating badges) */}
      <div
        data-testid="settings-live-preview"
        className="h-[172px] shrink-0 overflow-hidden border-b border-[#18202C]/10 transition-colors"
        style={{
          backgroundColor: recipe.theme.bg,
          color: recipe.theme.ink,
          paddingLeft: `${recipe.marginPx}px`,
          paddingRight: `${recipe.marginPx}px`,
          paddingTop: '18px',
          paddingBottom: '14px',
          writingMode: isVertical ? 'vertical-rl' : 'horizontal-tb',
          fontFamily: fontStackFor(recipe.fontFamily),
          fontSize: `${recipe.fontSizePx}px`,
          lineHeight: recipe.lineHeight,
        }}
      >
        <p className="m-0 indent-[2em] text-justify">{previewText}</p>
      </div>

      {/* Controls Area */}
      <div className="flex-1 overflow-y-auto px-4 py-3.5 flex flex-col gap-3 max-w-md w-full mx-auto">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-[15px] font-bold">詳細設定</h2>
          <button
            type="button"
            data-testid="close-settings-btn"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-full bg-[#18202C]/8 text-[13px] font-semibold cursor-pointer"
          >
            完成
          </button>
        </div>

        {/* Group 1: 閱讀 */}
        <div className="rounded-2xl bg-white p-3.5 border border-[#18202C]/[0.07] flex flex-col gap-3">
          <div className="text-[11px] font-bold text-[#6C7787] tracking-wide">閱讀</div>

          <div className="flex items-center justify-between text-[13px]">
            <span>翻頁手感</span>
            <div className="inline-flex rounded-xl bg-[#F5F7FA] p-0.5 border border-[#18202C]/10">
              {(['scroll', 'tap'] as ReadingMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  data-testid={`mode-${m}`}
                  onClick={() => onChangeReadingMode(m)}
                  className={`px-3 py-1 rounded-lg text-[12px] font-semibold cursor-pointer transition-colors ${
                    readingMode === m ? 'bg-[#2F6CA3] text-white' : 'text-[#6C7787]'
                  }`}
                >
                  {m === 'scroll' ? '上下滑動' : '左右點擊'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between text-[13px]">
            <span>文字方向</span>
            <div className="inline-flex rounded-xl bg-[#F5F7FA] p-0.5 border border-[#18202C]/10">
              {(['horizontal-tb', 'vertical-rl'] as WritingDirection[]).map((dir) => (
                <button
                  key={dir}
                  type="button"
                  data-testid={`dir-${dir}`}
                  onClick={() => onUpdateRecipe({ writingDirection: dir })}
                  className={`px-3 py-1 rounded-lg text-[12px] font-semibold cursor-pointer transition-colors ${
                    recipe.writingDirection === dir ? 'bg-[#2F6CA3] text-white' : 'text-[#6C7787]'
                  }`}
                >
                  {dir === 'horizontal-tb' ? '橫排' : '直排'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between text-[13px]">
            <span>繁簡轉換</span>
            <div className="inline-flex rounded-xl bg-[#F5F7FA] p-0.5 border border-[#18202C]/10">
              {(
                [
                  ['off', '原字'],
                  ['s2tw', '繁體'],
                  ['s2twp', '台灣詞'],
                ] as Array<[S2twMode, string]>
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  data-testid={`s2tw-${mode}`}
                  onClick={() => onUpdateRecipe({ s2twMode: mode })}
                  className={`px-2.5 py-1 rounded-lg text-[12px] font-semibold cursor-pointer transition-colors ${
                    recipe.s2twMode === mode ? 'bg-[#2F6CA3] text-white' : 'text-[#6C7787]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Group 2: 排版 */}
        <div className="rounded-2xl bg-white p-3.5 border border-[#18202C]/[0.07] flex flex-col gap-3">
          <div className="text-[11px] font-bold text-[#6C7787] tracking-wide">排版</div>

          <div className="flex items-center justify-between text-[13px]">
            <span>色調</span>
            <div className="inline-flex items-center gap-1.5">
              {DEFAULT_PRESETS.filter((p) => p.id !== 'preset-vertical').map((preset) => {
                const active = recipe.theme.bg.toLowerCase() === preset.theme.bg.toLowerCase();
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`theme-swatch-${preset.id}`}
                    onClick={() => {
                      if (recipe.builtIn && recipe.id !== 'preset-vertical') {
                        onSelectPreset(preset.id);
                      } else {
                        onUpdateRecipe({ theme: preset.theme });
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] font-semibold cursor-pointer border transition-colors ${
                      active
                        ? 'border-[#2F6CA3] bg-[#2F6CA3]/10 text-[#18202C]'
                        : 'border-[#18202C]/10 bg-[#F5F7FA] text-[#6C7787]'
                    }`}
                  >
                    <span
                      className="w-3 h-3 rounded-full border border-black/15 shrink-0"
                      style={{ backgroundColor: preset.theme.bg }}
                    />
                    <span>{preset.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between text-[13px]">
            <span>字級</span>
            <div className="inline-flex items-center gap-3">
              <button
                type="button"
                data-testid="font-dec"
                onClick={() =>
                  onUpdateRecipe({
                    fontSizePx: Math.max(RECIPE_BOUNDS.fontSizePx.min, recipe.fontSizePx - 1),
                  })
                }
                className="px-3 py-1 rounded-lg bg-[#F5F7FA] border border-[#18202C]/10 text-[12px] font-bold cursor-pointer"
              >
                A-
              </button>
              <span className="text-[13px] font-semibold w-10 text-center" data-testid="font-size-val">
                {recipe.fontSizePx}px
              </span>
              <button
                type="button"
                data-testid="font-inc"
                onClick={() =>
                  onUpdateRecipe({
                    fontSizePx: Math.min(RECIPE_BOUNDS.fontSizePx.max, recipe.fontSizePx + 1),
                  })
                }
                className="px-3 py-1 rounded-lg bg-[#F5F7FA] border border-[#18202C]/10 text-[12px] font-bold cursor-pointer"
              >
                A+
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between text-[13px]">
            <span>字體</span>
            <div className="inline-flex rounded-xl bg-[#F5F7FA] p-0.5 border border-[#18202C]/10">
              {(
                [
                  ['sans', '黑體'],
                  ['serif', '宋體'],
                  ['kai', '楷體'],
                ] as Array<[FontFamilyKey, string]>
              ).map(([ff, label]) => (
                <button
                  key={ff}
                  type="button"
                  onClick={() => onUpdateRecipe({ fontFamily: ff })}
                  className={`px-3 py-1 rounded-lg text-[12px] font-semibold cursor-pointer ${
                    recipe.fontFamily === ff ? 'bg-[#2F6CA3] text-white' : 'text-[#6C7787]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between text-[13px]">
            <span>
              行距 <strong className="ml-1">{recipe.lineHeight.toFixed(2)}</strong>
            </span>
            <input
              type="range"
              min={Math.round(RECIPE_BOUNDS.lineHeight.min * 20)}
              max={Math.round(RECIPE_BOUNDS.lineHeight.max * 20)}
              value={Math.round(recipe.lineHeight * 20)}
              onChange={(e) => onUpdateRecipe({ lineHeight: Number(e.target.value) / 20 })}
              className="w-32 accent-[#2F6CA3]"
            />
          </div>

          <div className="flex items-center justify-between text-[13px]">
            <span>
              左右邊距 <strong className="ml-1">{recipe.marginPx}px</strong>
            </span>
            <input
              type="range"
              min={RECIPE_BOUNDS.marginPx.min}
              max={RECIPE_BOUNDS.marginPx.max}
              value={recipe.marginPx}
              onChange={(e) => onUpdateRecipe({ marginPx: Number(e.target.value) })}
              className="w-32 accent-[#2F6CA3]"
            />
          </div>
        </div>

        {/* Group 3: 淨化 */}
        <div className="rounded-2xl bg-white p-3.5 border border-[#18202C]/[0.07] flex flex-col gap-3">
          <div className="text-[11px] font-bold text-[#6C7787] tracking-wide">淨化</div>
          <div className="flex items-center justify-between text-[13px]">
            <span>直角引號「」</span>
            <div className="inline-flex rounded-xl bg-[#F5F7FA] p-0.5 border border-[#18202C]/10">
              {[false, true].map((val) => (
                <button
                  key={String(val)}
                  type="button"
                  data-testid={`quote-${val ? 'on' : 'off'}`}
                  onClick={() => onUpdateRecipe({ normalizeQuotes: val })}
                  className={`px-3 py-1 rounded-lg text-[12px] font-semibold cursor-pointer ${
                    recipe.normalizeQuotes === val ? 'bg-[#2F6CA3] text-white' : 'text-[#6C7787]'
                  }`}
                >
                  {val ? '開' : '關'}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Custom Recipe Save / Manage / Share */}
        {savingName && (
          <div className="rounded-2xl bg-white p-3 border border-[#2F6CA3]/30 flex gap-2">
            <input
              type="text"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="輸入配方名稱"
              maxLength={12}
              className="flex-1 text-[13px] px-3 py-1.5 rounded-xl bg-[#F5F7FA] outline-none"
            />
            <button
              type="button"
              onClick={() => {
                onSaveCustomPreset(customName);
                setCustomName('');
                setSavingName(false);
              }}
              className="px-3.5 py-1.5 rounded-xl bg-[#2F6CA3] text-white text-[12.5px] font-semibold cursor-pointer"
            >
              儲存
            </button>
          </div>
        )}

        {shareUrl && (
          <div
            data-testid="recipe-share-output"
            className="rounded-2xl bg-white p-3 border border-dashed border-[#2F6CA3]/50 text-[11px] font-mono text-[#6C7787] break-all"
          >
            {shareUrl}
          </div>
        )}

        {manageOpen && (
          <div className="rounded-2xl bg-white p-3.5 border border-[#18202C]/[0.07] flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-[#6C7787]">全部配方（可釘選至快捷 4 格）</span>
              <button
                type="button"
                onClick={() => setManageOpen(false)}
                className="text-[11.5px] text-[#2F6CA3] font-semibold cursor-pointer"
              >
                收合
              </button>
            </div>
            {allPresets.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-2 py-1 text-[12.5px]">
                <button
                  type="button"
                  onClick={() => onSelectPreset(p.id)}
                  className={`font-semibold cursor-pointer truncate ${
                    p.id === recipe.id ? 'text-[#2F6CA3]' : 'text-[#18202C]'
                  }`}
                >
                  {p.name}
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  {([0, 1, 2, 3] as const).map((slot) => (
                    <button
                      key={slot}
                      type="button"
                      onClick={() => onPinPreset(p.id, slot)}
                      className={`w-6 h-6 rounded-md text-[11px] font-semibold cursor-pointer ${
                        p.pinnedSlot === slot
                          ? 'bg-[#2F6CA3] text-white'
                          : 'bg-[#F5F7FA] text-[#6C7787]'
                      }`}
                    >
                      {slot + 1}
                    </button>
                  ))}
                  {!p.builtIn && (
                    <button
                      type="button"
                      onClick={() => onDeletePreset(p.id)}
                      className="px-1.5 text-red-500 text-[12px] cursor-pointer"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="grid grid-cols-3 gap-2 pt-1 pb-4">
          <button
            type="button"
            onClick={() => setSavingName((v) => !v)}
            className="py-2.5 rounded-2xl bg-white border border-[#18202C]/10 text-[12.5px] font-semibold cursor-pointer"
          >
            存成配方
          </button>
          <button
            type="button"
            onClick={() => setManageOpen((v) => !v)}
            className="py-2.5 rounded-2xl bg-white border border-[#18202C]/10 text-[12.5px] font-semibold cursor-pointer"
          >
            釘選管理
          </button>
          <button
            type="button"
            data-testid="share-recipe-btn"
            onClick={handleShare}
            className="py-2.5 rounded-2xl bg-[#2F6CA3] text-white text-[12.5px] font-semibold cursor-pointer"
          >
            分享連結
          </button>
        </div>
      </div>
    </div>
  );
}
