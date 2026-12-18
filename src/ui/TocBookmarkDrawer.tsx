import { useEffect, useRef } from 'react';
import type { BookSummary, Bookmark } from '../core/types';

interface TocBookmarkDrawerProps {
  open: boolean;
  tab: 'toc' | 'bookmarks';
  book: BookSummary;
  currentChapterIndex: number;
  bookmarks: Bookmark[];
  onSwitchTab: (tab: 'toc' | 'bookmarks') => void;
  onSelectChapter: (chapterIndex: number) => void;
  onJumpBookmark: (bookmark: Bookmark) => void;
  onDeleteBookmark: (id: string) => void;
  onClose: () => void;
}

export function TocBookmarkDrawer({
  open,
  tab,
  book,
  currentChapterIndex,
  bookmarks,
  onSwitchTab,
  onSelectChapter,
  onJumpBookmark,
  onDeleteBookmark,
  onClose,
}: TocBookmarkDrawerProps) {
  const activeRowRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (open && tab === 'toc' && activeRowRef.current) {
      activeRowRef.current.scrollIntoView({ block: 'center' });
    }
  }, [open, tab]);

  if (!open) return null;

  return (
    <div
      data-testid="toc-bookmark-drawer"
      className="fixed inset-0 z-40 bg-black/25 backdrop-blur-xs flex items-end justify-center"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md h-[76vh] rounded-t-[28px] bg-[#F5F7FA] text-[#18202C] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 pt-4 pb-3 flex items-center justify-between border-b border-[#18202C]/[0.08] bg-white">
          <div className="inline-flex rounded-full bg-[#F5F7FA] p-1">
            <button
              type="button"
              data-testid="tab-toc"
              onClick={() => onSwitchTab('toc')}
              className={`px-4 py-1.5 rounded-full text-[13px] font-semibold cursor-pointer ${
                tab === 'toc' ? 'bg-[#18202C] text-white' : 'text-[#6C7787]'
              }`}
            >
              目錄
            </button>
            <button
              type="button"
              data-testid="tab-bookmarks"
              onClick={() => onSwitchTab('bookmarks')}
              className={`px-4 py-1.5 rounded-full text-[13px] font-semibold cursor-pointer ${
                tab === 'bookmarks' ? 'bg-[#18202C] text-white' : 'text-[#6C7787]'
              }`}
            >
              書籤 ({bookmarks.length})
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-[#F5F7FA] text-[#6C7787] text-[14px] font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-2">
          {tab === 'toc' ? (
            <div className="divide-y divide-[#18202C]/[0.06]">
              {book.chapterTitles.map((title, idx) => {
                const isCur = idx === currentChapterIndex;
                return (
                  <button
                    key={idx}
                    ref={isCur ? activeRowRef : null}
                    type="button"
                    data-testid={`toc-item-${idx}`}
                    onClick={() => {
                      onSelectChapter(idx);
                      onClose();
                    }}
                    className={`w-full text-left py-3 px-2 text-[14px] flex items-center justify-between gap-3 cursor-pointer ${
                      isCur ? 'text-[#2F6CA3] font-bold' : 'text-[#18202C]'
                    }`}
                  >
                    <span className="truncate">{title}</span>
                    {isCur && <span className="w-1.5 h-1.5 rounded-full bg-[#2F6CA3] shrink-0" />}
                  </button>
                );
              })}
            </div>
          ) : bookmarks.length === 0 ? (
            <div className="py-20 text-center text-[13.5px] text-[#6C7787]">尚無書籤</div>
          ) : (
            <div className="flex flex-col gap-2.5 py-2">
              {bookmarks.map((bm) => (
                <div
                  key={bm.id}
                  data-testid={`bookmark-item-${bm.id}`}
                  className="rounded-2xl bg-white p-3.5 shadow-xs flex items-start justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onJumpBookmark(bm);
                      onClose();
                    }}
                    className="flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <div className="text-[12.5px] font-semibold text-[#2F6CA3] truncate">{bm.chapterTitle}</div>
                    <div className="text-[13.5px] text-[#18202C] mt-1 line-clamp-2">{bm.excerpt}</div>
                  </button>
                  <button
                    type="button"
                    aria-label="刪除書籤"
                    data-testid={`delete-bookmark-${bm.id}`}
                    onClick={() => onDeleteBookmark(bm.id)}
                    className="w-7 h-7 rounded-full text-[#6C7787] hover:bg-red-50 hover:text-red-500 text-[12px] cursor-pointer shrink-0"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
