import { useCallback, useEffect, useState } from 'react';
import type {
  AnchorRecord,
  BookSummary,
  EncodingPreview,
  IngestResult,
  ParsedBook,
  ReadingMode,
  TextEncoding,
  TypographyRecipe,
} from './core/types';
import { DEFAULT_PRESETS, decodeRecipeHash, store } from './core/store';
import { parseBookBytes } from './core/ingest';
import type { IngestWorkerMessage } from './worker/ingest.worker';
import { LibraryView } from './ui/LibraryView';
import { ReaderView } from './ui/ReaderView';

function runWorkerIngest(
  file: File,
  onStage: (stage: string) => void,
  encodingOverride?: TextEncoding
): Promise<IngestResult> {
  return new Promise((resolve) => {
    void file.arrayBuffer().then((buffer) => {
      if (typeof Worker !== 'undefined') {
        try {
          const worker = new Worker(new URL('./worker/ingest.worker.ts', import.meta.url), {
            type: 'module',
          });
          worker.onmessage = (event: MessageEvent<IngestWorkerMessage>) => {
            const msg = event.data;
            if (msg.type === 'stage') {
              onStage(msg.stage === 'decoding' ? '偵測編碼中…' : '自動分章排版中…');
            } else if (msg.type === 'result') {
              worker.terminate();
              resolve(msg.result);
            }
          };
          worker.onerror = () => {
            worker.terminate();
            // Graceful fallback to main-thread parse if Worker cannot boot
            resolve(parseBookBytes(file.name, new Uint8Array(buffer), { encodingOverride }));
          };
          worker.postMessage({ fileName: file.name, buffer, encodingOverride }, [buffer]);
          return;
        } catch {
          // fallback below
        }
      }
      resolve(parseBookBytes(file.name, new Uint8Array(buffer), { encodingOverride }));
    });
  });
}

export default function App() {
  const [books, setBooks] = useState<BookSummary[]>([]);
  const [progressMap, setProgressMap] = useState<Map<string, AnchorRecord>>(new Map());
  const [presets, setPresets] = useState<TypographyRecipe[]>(DEFAULT_PRESETS);
  const [activeRecipeId, setActiveRecipeId] = useState<string>(DEFAULT_PRESETS[0].id);
  const [readingMode, setReadingMode] = useState<ReadingMode>('tap');

  const [openBookId, setOpenBookId] = useState<string | null>(null);
  const [openAnchor, setOpenAnchor] = useState<AnchorRecord | null>(null);

  const [importingStage, setImportingStage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [encodingPrompt, setEncodingPrompt] = useState<{ file: File; previews: EncodingPreview[] } | null>(null);
  const [duplicatePrompt, setDuplicatePrompt] = useState<{
    existing: BookSummary;
    onOpenExisting: () => void;
    onImportCopy: () => void;
  } | null>(null);
  const [incomingRecipe, setIncomingRecipe] = useState<{
    recipe: Omit<TypographyRecipe, 'id' | 'builtIn' | 'pinnedSlot'>;
    clamped: boolean;
  } | null>(null);

  const refreshLibrary = useCallback(async () => {
    const [bookList, pMap, presetList] = await Promise.all([
      store.listBooks(),
      store.getAllProgressMap(),
      store.listPresets(),
    ]);
    setBooks(bookList);
    setProgressMap(pMap);
    setPresets(presetList);
  }, []);

  const openBook = useCallback(async (bookId: string) => {
    const [book, anchor] = await Promise.all([store.getBook(bookId), store.reconcileAnchor(bookId)]);
    if (!book) return;
    await store.touchBookOpened(bookId);
    setOpenAnchor(anchor);
    setOpenBookId(bookId);
    if (window.location.hash !== `#book=${bookId}`) {
      window.history.replaceState(null, '', `#book=${bookId}`);
    }
  }, []);

  const handleHashNavigation = useCallback(async () => {
    const hash = window.location.hash;
    if (hash.startsWith('#recipe=')) {
      const decoded = decodeRecipeHash(hash);
      if (decoded.ok) {
        setIncomingRecipe({ recipe: decoded.recipe, clamped: decoded.clampedFields.length > 0 });
      } else {
        setErrorMessage(decoded.message);
      }
      window.history.replaceState(null, '', window.location.pathname);
    } else if (hash.startsWith('#book=')) {
      const id = hash.slice('#book='.length);
      if (id) await openBook(id);
    }
  }, [openBook]);

  // Startup hydration & live hashchange listener (#recipe= share link or #book= reload restore)
  useEffect(() => {
    void (async () => {
      const prefs = store.getPreferences();
      setActiveRecipeId(prefs.activeRecipeId);
      setReadingMode(prefs.readingMode);
      await refreshLibrary();
      await handleHashNavigation();
    })();

    const onHashChange = () => {
      void handleHashNavigation();
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [refreshLibrary, handleHashNavigation]);

  const commitParsedBook = useCallback(
    async (parsed: ParsedBook) => {
      setImportingStage('寫入本機書庫…');
      const created = await store.importBook(parsed, (done, total) => {
        setImportingStage(`寫入本機書庫（${done}/${total} 章）…`);
      });
      setImportingStage(null);
      await refreshLibrary();
      await openBook(created.id);
    },
    [refreshLibrary, openBook]
  );

  const handleImportFile = useCallback(
    async (file: File, encodingOverride?: TextEncoding) => {
      setErrorMessage(null);
      setEncodingPrompt(null);
      setImportingStage('準備讀取檔案…');

      const result = await runWorkerIngest(file, setImportingStage, encodingOverride);
      if (!result.ok) {
        setImportingStage(null);
        if (result.code === 'LOW_ENCODING_CONFIDENCE' && result.previews) {
          setEncodingPrompt({ file, previews: result.previews });
        } else {
          setErrorMessage(result.message);
        }
        return;
      }

      const existing = await store.findBookByFingerprint(result.book.fingerprint);
      if (existing) {
        setImportingStage(null);
        setDuplicatePrompt({
          existing,
          onOpenExisting: () => {
            setDuplicatePrompt(null);
            void openBook(existing.id);
          },
          onImportCopy: () => {
            setDuplicatePrompt(null);
            void commitParsedBook(result.book);
          },
        });
        return;
      }

      await commitParsedBook(result.book);
    },
    [commitParsedBook, openBook]
  );

  const activeRecipe = presets.find((p) => p.id === activeRecipeId) ?? presets[0] ?? DEFAULT_PRESETS[0];
  const pinnedPresets = presets.filter((p) => p.pinnedSlot !== null && p.pinnedSlot !== undefined).slice(0, 4);
  const openBookSummary = openBookId ? books.find((b) => b.id === openBookId) ?? null : null;

  const handleSelectPreset = (id: string) => {
    const target = presets.find((p) => p.id === id);
    if (target && target.builtIn) {
      const nextDirection =
        target.id === 'preset-vertical'
          ? 'vertical-rl'
          : activeRecipe.id === 'preset-vertical'
            ? 'horizontal-tb'
            : activeRecipe.writingDirection;

      const merged: TypographyRecipe = {
        ...target,
        fontFamily: activeRecipe.fontFamily,
        fontSizePx: activeRecipe.fontSizePx,
        lineHeight: activeRecipe.lineHeight,
        marginPx: activeRecipe.marginPx,
        s2twMode: activeRecipe.s2twMode,
        normalizeQuotes: activeRecipe.normalizeQuotes,
        writingDirection: nextDirection,
      };
      setPresets((prev) => prev.map((p) => (p.id === merged.id ? merged : p)));
      setActiveRecipeId(id);
      store.savePreferences({ activeRecipeId: id });
      void store.savePreset(merged);
      return;
    }

    setActiveRecipeId(id);
    store.savePreferences({ activeRecipeId: id });
  };

  const handleUpdateRecipe = async (patch: Partial<TypographyRecipe>) => {
    const updated: TypographyRecipe = { ...activeRecipe, ...patch };
    setPresets((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    await store.savePreset(updated);
  };

  const handleChangeReadingMode = (mode: ReadingMode) => {
    setReadingMode(mode);
    store.savePreferences({ readingMode: mode });
  };

  const handleSaveCustomPreset = async (name: string) => {
    const created = await store.createCustomPreset(name, {
      theme: activeRecipe.theme,
      fontFamily: activeRecipe.fontFamily,
      fontSizePx: activeRecipe.fontSizePx,
      lineHeight: activeRecipe.lineHeight,
      marginPx: activeRecipe.marginPx,
      writingDirection: activeRecipe.writingDirection,
      s2twMode: activeRecipe.s2twMode,
      normalizeQuotes: activeRecipe.normalizeQuotes,
    });
    const list = await store.listPresets();
    setPresets(list);
    handleSelectPreset(created.id);
  };

  const handleDeletePreset = async (id: string) => {
    await store.deletePreset(id);
    const list = await store.listPresets();
    setPresets(list);
    if (activeRecipeId === id && list[0]) {
      handleSelectPreset(list[0].id);
    }
  };

  const handlePinPreset = async (id: string, slot: 0 | 1 | 2 | 3) => {
    await store.pinPresetToSlot(id, slot);
    setPresets(await store.listPresets());
  };

  return (
    <>
      {openBookSummary && openAnchor ? (
        <ReaderView
          book={openBookSummary}
          initialAnchor={openAnchor}
          recipe={activeRecipe}
          pinnedPresets={pinnedPresets.length === 4 ? pinnedPresets : presets.slice(0, 4)}
          allPresets={presets}
          readingMode={readingMode}
          onBackToLibrary={async () => {
            setOpenBookId(null);
            setOpenAnchor(null);
            window.history.replaceState(null, '', window.location.pathname);
            await refreshLibrary();
          }}
          onSelectPreset={handleSelectPreset}
          onUpdateRecipe={(p) => void handleUpdateRecipe(p)}
          onChangeReadingMode={handleChangeReadingMode}
          onSaveCustomPreset={(n) => void handleSaveCustomPreset(n)}
          onDeletePreset={(id) => void handleDeletePreset(id)}
          onPinPreset={(id, slot) => void handlePinPreset(id, slot)}
        />
      ) : (
        <LibraryView
          books={books}
          progressMap={progressMap}
          importingStage={importingStage}
          errorMessage={errorMessage}
          encodingPrompt={encodingPrompt}
          duplicatePrompt={duplicatePrompt}
          onDismissError={() => setErrorMessage(null)}
          onSelectEncoding={(file, enc) => void handleImportFile(file, enc)}
          onCancelEncoding={() => setEncodingPrompt(null)}
          onImportFile={(file) => void handleImportFile(file)}
          onOpenBook={(id) => void openBook(id)}
          onDeleteBook={async (id) => {
            await store.deleteBook(id);
            await refreshLibrary();
          }}
        />
      )}

      {/* Shared #recipe= Confirmation Preview Modal */}
      {incomingRecipe && (
        <div
          data-testid="incoming-recipe-modal"
          className="fixed inset-0 z-50 bg-black/35 backdrop-blur-xs flex items-center justify-center p-5"
        >
          <div className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl">
            <h3 className="text-[16px] font-bold text-[#18202C]">套用分享配方：{incomingRecipe.recipe.name}</h3>
            <div
              className="mt-3 rounded-2xl p-4 border border-black/10"
              style={{
                backgroundColor: incomingRecipe.recipe.theme.bg,
                color: incomingRecipe.recipe.theme.ink,
                fontSize: `${incomingRecipe.recipe.fontSizePx}px`,
                lineHeight: incomingRecipe.recipe.lineHeight,
              }}
            >
              「這是一段排版配方預覽，確認喜歡後再一鍵加入。」
            </div>
            <div className="mt-3 text-[12px] text-[#6C7787]">
              {incomingRecipe.recipe.fontSizePx}px · 行距 {incomingRecipe.recipe.lineHeight} ·{' '}
              {incomingRecipe.recipe.writingDirection === 'vertical-rl' ? '直排' : '橫排'}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIncomingRecipe(null)}
                className="px-4 py-2 rounded-full bg-[#18202C]/6 text-[#18202C] text-[13px] font-semibold cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                data-testid="confirm-import-recipe"
                onClick={async () => {
                  const created = await store.createCustomPreset(incomingRecipe.recipe.name, incomingRecipe.recipe);
                  const list = await store.listPresets();
                  setPresets(list);
                  handleSelectPreset(created.id);
                  setIncomingRecipe(null);
                }}
                className="px-4 py-2 rounded-full bg-[#2F6CA3] text-white text-[13px] font-semibold cursor-pointer"
              >
                儲存並套用
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
