import { useRef, useState } from 'react';
import type { AnchorRecord, BookSummary, EncodingPreview, TextEncoding } from '../core/types';
import { store } from '../core/store';

interface LibraryViewProps {
  books: BookSummary[];
  progressMap: Map<string, AnchorRecord>;
  importingStage: string | null;
  errorMessage: string | null;
  encodingPrompt: { file: File; previews: EncodingPreview[] } | null;
  duplicatePrompt: { existing: BookSummary; onOpenExisting: () => void; onImportCopy: () => void } | null;
  onDismissError: () => void;
  onSelectEncoding: (file: File, encoding: TextEncoding) => void;
  onCancelEncoding: () => void;
  onImportFile: (file: File) => void;
  onOpenBook: (bookId: string) => void;
  onDeleteBook: (bookId: string) => void;
}

export function LibraryView({
  books,
  progressMap,
  importingStage,
  errorMessage,
  encodingPrompt,
  duplicatePrompt,
  onDismissError,
  onSelectEncoding,
  onCancelEncoding,
  onImportFile,
  onOpenBook,
  onDeleteBook,
}: LibraryViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [menuBookId, setMenuBookId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const heroBook = books[0];
  const restBooks = books.slice(1);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onImportFile(file);
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onImportFile(file);
  };

  const fmtPct = (book: BookSummary) => {
    const pct = store.computeProgressPercent(book, progressMap.get(book.id));
    return `${pct.toFixed(1)}%`;
  };

  const currentChapterTitle = (book: BookSummary) => {
    const anchor = progressMap.get(book.id);
    const idx = anchor?.chapterIndex ?? 0;
    return book.chapterTitles[idx] ?? `第 ${idx + 1} 章`;
  };

  return (
    <div
      className={`min-h-full w-full flex flex-col bg-[#F5F7FA] text-[#18202C] transition-colors ${
        dragging ? 'ring-2 ring-inset ring-[#2F6CA3]/50 bg-[#EDF3F9]' : ''
      }`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      onClick={() => menuBookId && setMenuBookId(null)}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".txt,.epub,text/plain,application/epub+zip"
        className="hidden"
        data-testid="file-input"
        onChange={handleFileChange}
      />

      {/* Minimal Header */}
      <header className="w-full max-w-md mx-auto px-5 pt-6 pb-3 flex items-center justify-between">
        <h1 className="text-[22px] font-bold tracking-tight text-[#18202C]">書架</h1>
        <button
          type="button"
          data-testid="import-button"
          onClick={() => fileInputRef.current?.click()}
          className="px-4 py-2 rounded-full bg-[#2F6CA3] text-white text-[13px] font-semibold shadow-[0_4px_12px_rgba(47,108,163,0.25)] active:scale-95 transition-transform cursor-pointer"
        >
          + 匯入
        </button>
      </header>

      <main className="w-full max-w-md mx-auto px-5 pb-10 flex-1 flex flex-col gap-5">
        {importingStage && (
          <div
            data-testid="import-progress"
            className="rounded-2xl bg-white px-4 py-3 text-[13px] text-[#2F6CA3] font-medium shadow-sm flex items-center gap-2.5"
          >
            <span className="inline-block w-2 h-2 rounded-full bg-[#2F6CA3] animate-pulse" />
            <span>{importingStage}</span>
          </div>
        )}

        {books.length === 0 && !importingStage ? (
          <div className="flex-1 flex flex-col items-center justify-center py-24 text-center">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-6 py-3.5 rounded-full bg-[#18202C] text-white text-[14px] font-semibold shadow-md active:scale-95 transition-transform cursor-pointer"
            >
              + 匯入 TXT / EPUB
            </button>
          </div>
        ) : null}

        {/* Hero Book Card (Variant B Refined — zero extra badges) */}
        {heroBook && (
          <section
            data-testid="hero-book-card"
            className="rounded-[22px] bg-white p-5 shadow-[0_10px_28px_rgba(20,35,60,0.06),0_1px_2px_rgba(20,35,60,0.04)] border border-white/90 relative"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <h2 className="text-[19px] font-bold text-[#18202C] truncate">{heroBook.title}</h2>
                <p className="text-[13px] text-[#6C7787] mt-1 truncate">{currentChapterTitle(heroBook)}</p>
              </div>
              <button
                type="button"
                aria-label="更多操作"
                data-testid={`book-menu-${heroBook.id}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuBookId(menuBookId === heroBook.id ? null : heroBook.id);
                }}
                className="w-8 h-8 rounded-full flex items-center justify-center text-[#6C7787] hover:bg-black/5 cursor-pointer shrink-0"
              >
                ⋯
              </button>
            </div>

            {menuBookId === heroBook.id && (
              <div
                className="absolute right-4 top-14 z-20 rounded-2xl bg-white shadow-xl border border-black/5 py-1.5 min-w-[120px]"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  data-testid={`delete-book-${heroBook.id}`}
                  onClick={() => {
                    setMenuBookId(null);
                    onDeleteBook(heroBook.id);
                  }}
                  className="w-full text-left px-4 py-2 text-[13px] text-red-600 font-medium hover:bg-red-50 cursor-pointer"
                >
                  刪除書籍
                </button>
              </div>
            )}

            <div className="h-1.5 rounded-full bg-[#E9EEF5] my-4 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#2F6CA3] to-[#5C95C9] transition-all"
                style={{ width: `${Math.max(2, store.computeProgressPercent(heroBook, progressMap.get(heroBook.id)))}%` }}
              />
            </div>

            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-medium text-[#6C7787]">{fmtPct(heroBook)}</span>
              <button
                type="button"
                data-testid="resume-book-button"
                onClick={() => onOpenBook(heroBook.id)}
                className="px-4 py-2 rounded-full bg-[#18202C] text-white text-[13px] font-semibold active:scale-95 transition-transform cursor-pointer"
              >
                繼續閱讀
              </button>
            </div>
          </section>
        )}

        {/* Recent Books List */}
        {restBooks.length > 0 && (
          <section className="flex flex-col gap-2">
            <h3 className="text-[12px] font-semibold text-[#6C7787] px-1">最近匯入</h3>
            <div className="rounded-[20px] bg-white px-4 shadow-[0_4px_16px_rgba(20,35,60,0.04)] divide-y divide-[#18202C]/[0.07]">
              {restBooks.map((book) => (
                <div
                  key={book.id}
                  className="py-3.5 flex items-center justify-between gap-3 relative"
                >
                  <button
                    type="button"
                    onClick={() => onOpenBook(book.id)}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className="text-[15px] font-semibold text-[#18202C] truncate">{book.title}</div>
                    <div className="text-[12px] text-[#6C7787] mt-0.5">
                      {book.format.toUpperCase()} · {book.chapterCount} 章
                    </div>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="px-2.5 py-1 rounded-full bg-[#2F6CA3]/10 text-[#2F6CA3] text-[12px] font-semibold">
                      {fmtPct(book)}
                    </span>
                    <button
                      type="button"
                      aria-label="更多操作"
                      data-testid={`book-menu-${book.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenuBookId(menuBookId === book.id ? null : book.id);
                      }}
                      className="w-7 h-7 rounded-full flex items-center justify-center text-[#6C7787] hover:bg-black/5 cursor-pointer"
                    >
                      ⋯
                    </button>
                  </div>

                  {menuBookId === book.id && (
                    <div
                      className="absolute right-0 top-12 z-20 rounded-2xl bg-white shadow-xl border border-black/5 py-1.5 min-w-[120px]"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        data-testid={`delete-book-${book.id}`}
                        onClick={() => {
                          setMenuBookId(null);
                          onDeleteBook(book.id);
                        }}
                        className="w-full text-left px-4 py-2 text-[13px] text-red-600 font-medium hover:bg-red-50 cursor-pointer"
                      >
                        刪除書籍
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
      </main>

      {/* Error Dialog */}
      {errorMessage && (
        <div className="fixed inset-0 z-50 bg-black/30 backdrop-blur-xs flex items-center justify-center p-6">
          <div className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl">
            <h3 className="text-[16px] font-bold text-[#18202C]">無法匯入</h3>
            <p className="text-[13.5px] text-[#6C7787] mt-2 leading-relaxed">{errorMessage}</p>
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={onDismissError}
                className="px-5 py-2 rounded-full bg-[#18202C] text-white text-[13px] font-semibold cursor-pointer"
              >
                知道了
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Duplicate Book Dialog */}
      {duplicatePrompt && (
        <div className="fixed inset-0 z-50 bg-black/30 backdrop-blur-xs flex items-center justify-center p-6">
          <div className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl">
            <h3 className="text-[16px] font-bold text-[#18202C]">已有相同書籍</h3>
            <p className="text-[13.5px] text-[#6C7787] mt-2">
              書架中已有《{duplicatePrompt.existing.title}》，要直接開啟現有進度嗎？
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={duplicatePrompt.onImportCopy}
                className="px-4 py-2 rounded-full bg-[#18202C]/5 text-[#18202C] text-[13px] font-semibold cursor-pointer"
              >
                匯入新副本
              </button>
              <button
                type="button"
                onClick={duplicatePrompt.onOpenExisting}
                className="px-4 py-2 rounded-full bg-[#2F6CA3] text-white text-[13px] font-semibold cursor-pointer"
              >
                開啟現有
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manual Encoding Override Dialog */}
      {encodingPrompt && (
        <div className="fixed inset-0 z-50 bg-black/30 backdrop-blur-xs flex items-center justify-center p-5">
          <div className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl max-h-[82vh] flex flex-col">
            <h3 className="text-[16px] font-bold text-[#18202C]">選擇文字編碼</h3>
            <div className="mt-3 flex flex-col gap-2.5 overflow-y-auto">
              {encodingPrompt.previews.map((pv) => (
                <button
                  key={pv.encoding}
                  type="button"
                  onClick={() => onSelectEncoding(encodingPrompt.file, pv.encoding)}
                  className="text-left rounded-2xl border border-[#18202C]/10 p-3 hover:border-[#2F6CA3] transition-colors cursor-pointer"
                >
                  <div className="text-[12px] font-bold uppercase text-[#2F6CA3]">{pv.encoding}</div>
                  <div className="text-[12.5px] text-[#18202C] mt-1 line-clamp-3 leading-relaxed">
                    {pv.sample || '（無法預覽）'}
                  </div>
                </button>
              ))}
            </div>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={onCancelEncoding}
                className="px-4 py-2 rounded-full bg-[#18202C]/5 text-[#18202C] text-[13px] font-semibold cursor-pointer"
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
