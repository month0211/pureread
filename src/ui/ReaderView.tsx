import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  AnchorRecord,
  BookSummary,
  Bookmark,
  ReadingMode,
  TransformedChapter,
  TypographyRecipe,
} from '../core/types';
import { store } from '../core/store';
import {
  computeHorizontalPageCount,
  fontStackFor,
  getVerticalLogicalScroll,
  measureVerticalPagination,
  probeVisibleAnchor,
  rawOffsetToDomOffset,
  setVerticalLogicalScroll,
  transformChapter,
  type VerticalPageStop,
} from '../core/readerEngine';
import { SettingsDrawer } from './SettingsDrawer';
import { TocBookmarkDrawer } from './TocBookmarkDrawer';

interface ReaderViewProps {
  book: BookSummary;
  initialAnchor: AnchorRecord;
  recipe: TypographyRecipe;
  pinnedPresets: TypographyRecipe[];
  allPresets: TypographyRecipe[];
  readingMode: ReadingMode;
  onBackToLibrary: () => void;
  onSelectPreset: (id: string) => void;
  onUpdateRecipe: (patch: Partial<TypographyRecipe>) => void;
  onChangeReadingMode: (mode: ReadingMode) => void;
  onSaveCustomPreset: (name: string) => void;
  onDeletePreset: (id: string) => void;
  onPinPreset: (id: string, slot: 0 | 1 | 2 | 3) => void;
}

export function ReaderView({
  book,
  initialAnchor,
  recipe,
  pinnedPresets,
  allPresets,
  readingMode,
  onBackToLibrary,
  onSelectPreset,
  onUpdateRecipe,
  onChangeReadingMode,
  onSaveCustomPreset,
  onDeletePreset,
  onPinPreset,
}: ReaderViewProps) {
  const [chapterIndex, setChapterIndex] = useState(
    Math.min(book.chapterCount - 1, Math.max(0, initialAnchor.chapterIndex))
  );
  const [chapter, setChapter] = useState<TransformedChapter | null>(null);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'toc' | 'bookmarks' | null>(null);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [isBookmarkedHere, setIsBookmarkedHere] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Pagination state (tap mode)
  const [pageIdx, setPageIdx] = useState(0);
  const [pageCount, setPageCount] = useState(1);
  const [pageStride, setPageStride] = useState<number>(() =>
    typeof window !== 'undefined' ? Math.max(200, Math.floor(window.innerWidth)) : 390
  );
  const [verticalStops, setVerticalStops] = useState<VerticalPageStop[]>([
    { logicalScrollOffset: 0, leftMaskWidth: recipe.marginPx },
  ]);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const gestureLayerRef = useRef<HTMLDivElement | null>(null);
  const pageIdxRef = useRef<number>(0);
  const pageStrideRef = useRef<number>(pageStride);
  const animTimerRef = useRef<number | null>(null);
  const pendingAnchorRef = useRef<{ paragraphIndex: number; rawCharOffset: number; jumpToEnd?: boolean }>({
    paragraphIndex: initialAnchor.paragraphIndex,
    rawCharOffset: initialAnchor.rawCharOffset,
  });
  const scrollTimerRef = useRef<number | null>(null);
  const pointerDragRef = useRef<{
    x: number;
    y: number;
    time: number;
    pointerId: number;
    swiping: boolean;
    lastDx: number;
  } | null>(null);

  const updatePageIdx = useCallback((idx: number) => {
    pageIdxRef.current = idx;
    setPageIdx(idx);
  }, []);

  const prefersReducedMotion = () =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const isVertical = recipe.writingDirection === 'vertical-rl';
  const isTap = readingMode === 'tap';
  const isDark =
    recipe.theme.bg.toLowerCase().startsWith('#1') || recipe.theme.bg.toLowerCase().startsWith('#0');

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2000);
  }, []);

  // Load bookmarks
  const refreshBookmarks = useCallback(async () => {
    const list = await store.listBookmarks(book.id);
    setBookmarks(list);
  }, [book.id]);

  useEffect(() => {
    void refreshBookmarks();
  }, [refreshBookmarks]);

  // Load & transform active chapter + background lookahead next chapter
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const raw = await store.readChapter(book.id, chapterIndex);
      if (!raw || cancelled) return;
      const transformed = await transformChapter(raw, {
        s2twMode: recipe.s2twMode,
        normalizeQuotes: recipe.normalizeQuotes,
      });
      if (cancelled) return;
      setChapter(transformed);

      // Pre-convert chapterIndex + 1 in the background for instant chapter transitions
      if (chapterIndex + 1 < book.chapterCount) {
        void store.readChapter(book.id, chapterIndex + 1).then((nextRaw) => {
          if (nextRaw) {
            void transformChapter(nextRaw, {
              s2twMode: recipe.s2twMode,
              normalizeQuotes: recipe.normalizeQuotes,
            });
          }
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [book.id, book.chapterCount, chapterIndex, recipe.s2twMode, recipe.normalizeQuotes]);

  // Synchronous live DOM anchor capture & persist (temporarily lifts gesture overlay so caret hit-testing sees prose)
  const persistCurrentAnchorSync = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || !chapter) return null;
    const gl = gestureLayerRef.current;
    const prevPE = gl ? gl.style.pointerEvents : '';
    if (gl) gl.style.pointerEvents = 'none';
    let anchor;
    try {
      anchor = probeVisibleAnchor({
        container: vp,
        bookId: book.id,
        chapterIndex: chapter.chapterIndex,
        writingDirection: recipe.writingDirection,
        marginPx: recipe.marginPx,
        rawBlocks: chapter.rawBlocks,
        renderedBlocks: chapter.blocks,
      });
    } finally {
      if (gl) gl.style.pointerEvents = prevPE;
    }
    const { record, storageWarning } = store.saveAnchorSync(anchor);
    if (storageWarning) showToast(storageWarning);

    const matchedBm = bookmarks.some(
      (b) => b.chapterIndex === record.chapterIndex && b.paragraphIndex === record.paragraphIndex
    );
    setIsBookmarkedHere(matchedBm);
    return record;
  }, [book.id, chapter, recipe.writingDirection, recipe.marginPx, bookmarks, showToast]);

  // Wire visibilitychange + pagehide + unmount synchronous flush (Zero-Rollback Invariant)
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        persistCurrentAnchorSync();
      }
    };
    const onPageHide = () => {
      persistCurrentAnchorSync();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      if (animTimerRef.current) window.clearTimeout(animTimerRef.current);
      persistCurrentAnchorSync();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [persistCurrentAnchorSync]);

  // Measure pagination geometry & restore pending canonical anchor
  const layoutAndRestoreAnchor = useCallback(() => {
    const vp = viewportRef.current;
    const content = contentRef.current;
    if (!vp || !content || !chapter) return;

    const exactStride = Math.floor(vp.getBoundingClientRect().width);
    if (exactStride <= 0) return;

    if (isTap && !isVertical && exactStride !== pageStrideRef.current) {
      pageStrideRef.current = exactStride;
      setPageStride(exactStride);
      return;
    }

    const stride = isTap && !isVertical ? pageStrideRef.current : vp.clientWidth;
    if (stride <= 0) return;

    // Never animate geometry restores or chapter switches
    content.style.transition = 'none';

    let computedStops: VerticalPageStop[] = [{ logicalScrollOffset: 0, leftMaskWidth: recipe.marginPx }];
    let totalPages = 1;

    if (isTap && isVertical) {
      content.style.transform = 'none';
      const geom = measureVerticalPagination(vp, content, recipe.marginPx);
      computedStops = geom.stops;
      totalPages = geom.pageCount;
      setVerticalStops(computedStops);
      setPageCount(totalPages);
    } else if (isTap && !isVertical) {
      vp.scrollLeft = 0;
      totalPages = computeHorizontalPageCount(content.scrollWidth, stride);
      setPageCount(totalPages);
    } else {
      content.style.transform = 'none';
      setPageCount(1);
    }

    const pending = pendingAnchorRef.current;
    if (pending.jumpToEnd) {
      if (isTap && isVertical) {
        const lastIdx = Math.max(0, totalPages - 1);
        updatePageIdx(lastIdx);
        setVerticalLogicalScroll(vp, computedStops[lastIdx]?.logicalScrollOffset ?? 0);
      } else if (isTap && !isVertical) {
        const lastIdx = Math.max(0, totalPages - 1);
        updatePageIdx(lastIdx);
        vp.scrollLeft = 0;
        content.style.transform = `translate3d(${-lastIdx * stride}px, 0, 0)`;
      } else if (isVertical) {
        setVerticalLogicalScroll(vp, Math.max(0, vp.scrollWidth - stride));
      } else {
        vp.scrollTop = Math.max(0, vp.scrollHeight - vp.clientHeight);
      }
      pendingAnchorRef.current = { paragraphIndex: 0, rawCharOffset: 0 };
      return;
    }

    // Locate target paragraph element & optional proportional character range
    const targetEl = content.querySelector<HTMLElement>(`[data-p-idx="${pending.paragraphIndex}"]`);
    if (!targetEl) {
      if (isTap) updatePageIdx(0);
      if (isVertical) {
        setVerticalLogicalScroll(vp, 0);
      } else if (isTap) {
        vp.scrollLeft = 0;
        content.style.transform = 'translate3d(0px, 0, 0)';
      } else {
        vp.scrollLeft = 0;
        vp.scrollTop = 0;
      }
      return;
    }

    const getAnchorClientRect = (): DOMRect => {
      const textNode = targetEl.firstChild;
      if (textNode && textNode.nodeType === Node.TEXT_NODE && pending.rawCharOffset > 0) {
        const rawLen = chapter.rawBlocks[pending.paragraphIndex]?.text.length ?? 0;
        const domLen = textNode.textContent?.length ?? 0;
        const domOff = Math.min(Math.max(0, domLen - 1), rawOffsetToDomOffset(pending.rawCharOffset, rawLen, domLen));
        try {
          const range = document.createRange();
          range.setStart(textNode, domOff);
          range.setEnd(textNode, Math.min(domLen, domOff + 1));
          const r = range.getBoundingClientRect();
          if (r.width > 0 || r.height > 0) return r;
        } catch {
          // fallback to block rect
        }
      }
      return targetEl.getBoundingClientRect();
    };

    if (isTap && isVertical) {
      const vpRect = vp.getBoundingClientRect();
      const curLogical = getVerticalLogicalScroll(vp);
      const anchorRect = getAnchorClientRect();
      const distFromStart = curLogical + (vpRect.right - recipe.marginPx - anchorRect.right);
      let bestIdx = 0;
      for (let i = 0; i < computedStops.length; i++) {
        if (computedStops[i].logicalScrollOffset <= distFromStart + 4) bestIdx = i;
      }
      updatePageIdx(bestIdx);
      setVerticalLogicalScroll(vp, computedStops[bestIdx]?.logicalScrollOffset ?? 0);
    } else if (isTap && !isVertical) {
      const contentRect = content.getBoundingClientRect();
      const anchorRect = getAnchorClientRect();
      // Invariant to translate3d because both contentRect.left and anchorRect.left shift together
      const absLeft = anchorRect.left - contentRect.left;
      const targetPage = Math.max(0, Math.min(totalPages - 1, Math.floor(absLeft / stride)));
      updatePageIdx(targetPage);
      vp.scrollLeft = 0;
      content.style.transform = `translate3d(${-targetPage * stride}px, 0, 0)`;
    } else if (!isTap && isVertical) {
      const vpRect = vp.getBoundingClientRect();
      const curLogical = getVerticalLogicalScroll(vp);
      const anchorRect = getAnchorClientRect();
      const targetLogical = Math.max(0, curLogical + (vpRect.right - recipe.marginPx - anchorRect.right));
      setVerticalLogicalScroll(vp, targetLogical);
    } else {
      const vpRect = vp.getBoundingClientRect();
      const anchorRect = getAnchorClientRect();
      const targetTop = Math.max(0, vp.scrollTop + (anchorRect.top - vpRect.top) - 48);
      vp.scrollTop = targetTop;
    }
  }, [chapter, isTap, isVertical, recipe.marginPx, updatePageIdx]);

  useLayoutEffect(() => {
    if (!chapter) return;
    layoutAndRestoreAnchor();
  }, [
    chapter,
    isTap,
    isVertical,
    pageStride,
    recipe.fontSizePx,
    recipe.lineHeight,
    recipe.marginPx,
    recipe.fontFamily,
    layoutAndRestoreAnchor,
  ]);

  // Debounced ResizeObserver preserving anchor ONLY when viewport dimensions genuinely change
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    let lastW = Math.floor(vp.getBoundingClientRect().width);
    let lastH = Math.floor(vp.getBoundingClientRect().height);
    let resizeTimer: number | null = null;

    const ro = new ResizeObserver(() => {
      const nextW = Math.floor(vp.getBoundingClientRect().width);
      const nextH = Math.floor(vp.getBoundingClientRect().height);
      if (nextW === lastW && nextH === lastH) return;
      lastW = nextW;
      lastH = nextH;

      const cur = persistCurrentAnchorSync();
      if (cur) {
        pendingAnchorRef.current = {
          paragraphIndex: cur.paragraphIndex,
          rawCharOffset: cur.rawCharOffset,
        };
      }
      if (resizeTimer) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        if (nextW > 0 && nextW !== pageStrideRef.current) {
          pageStrideRef.current = nextW;
          setPageStride(nextW);
        } else {
          layoutAndRestoreAnchor();
        }
      }, 100);
    });
    ro.observe(vp);
    return () => {
      ro.disconnect();
      if (resizeTimer) window.clearTimeout(resizeTimer);
    };
  }, [persistCurrentAnchorSync, layoutAndRestoreAnchor]);

  // Synchronously resolve the first paragraph on a horizontal column page (invariant to CSS transition/transform)
  const findFirstParagraphOnHorizontalPage = useCallback((content: HTMLElement, targetPage: number, stride: number) => {
    const contentRect = content.getBoundingClientRect();
    const pageMinX = targetPage * stride - 2;
    const pageMaxX = (targetPage + 1) * stride - 2;
    const els = content.querySelectorAll<HTMLElement>('[data-p-idx]');
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      const rects = el.getClientRects();
      for (let j = 0; j < rects.length; j++) {
        const cr = rects[j];
        if (cr.width <= 0 || cr.height <= 0) continue;
        const absLeft = cr.left - contentRect.left;
        if (absLeft >= pageMinX && absLeft < pageMaxX) {
          const pIdx = Number(el.getAttribute('data-p-idx'));
          if (Number.isFinite(pIdx)) return pIdx;
        }
      }
    }
    return 0;
  }, []);

  // Page turning (Tap & Swipe mode) with crisp 220ms GPU slide animation + instant synchronous Zero-Rollback
  const goToPage = useCallback(
    (nextPage: number, animate = true) => {
      const vp = viewportRef.current;
      const content = contentRef.current;
      if (!vp) return;

      if (animTimerRef.current) {
        window.clearTimeout(animTimerRef.current);
        animTimerRef.current = null;
      }

      if (nextPage < 0) {
        if (chapterIndex > 0) {
          if (content) content.style.transition = 'none';
          pendingAnchorRef.current = { paragraphIndex: 0, rawCharOffset: 0, jumpToEnd: true };
          setChapterIndex(chapterIndex - 1);
        } else if (content && !isVertical) {
          // Snap back smoothly at start of book
          content.style.transition = prefersReducedMotion() ? 'none' : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)';
          content.style.transform = 'translate3d(0px, 0, 0)';
        }
        return;
      }
      if (nextPage >= pageCount) {
        if (chapterIndex + 1 < book.chapterCount) {
          if (content) content.style.transition = 'none';
          pendingAnchorRef.current = { paragraphIndex: 0, rawCharOffset: 0 };
          setChapterIndex(chapterIndex + 1);
        } else if (content && !isVertical) {
          // Snap back smoothly at end of book
          content.style.transition = prefersReducedMotion() ? 'none' : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)';
          content.style.transform = `translate3d(${-pageIdxRef.current * pageStrideRef.current}px, 0, 0)`;
        }
        return;
      }

      const shouldAnimate = animate && !prefersReducedMotion();
      updatePageIdx(nextPage);

      if (isVertical) {
        setVerticalLogicalScroll(vp, verticalStops[nextPage]?.logicalScrollOffset ?? 0, shouldAnimate);
        if (shouldAnimate) {
          animTimerRef.current = window.setTimeout(() => {
            const settled = persistCurrentAnchorSync();
            if (settled) {
              pendingAnchorRef.current = {
                paragraphIndex: settled.paragraphIndex,
                rawCharOffset: settled.rawCharOffset,
              };
            }
          }, 260);
        } else {
          const saved = persistCurrentAnchorSync();
          if (saved) {
            pendingAnchorRef.current = {
              paragraphIndex: saved.paragraphIndex,
              rawCharOffset: saved.rawCharOffset,
            };
          }
        }
      } else if (content) {
        const stride = pageStrideRef.current;
        vp.scrollLeft = 0;

        // Instant synchronous Zero-Rollback write BEFORE transition finishes so rapid app kills never roll back
        if (chapter) {
          const destParagraph = findFirstParagraphOnHorizontalPage(content, nextPage, stride);
          const { record } = store.saveAnchorSync({
            bookId: book.id,
            chapterIndex: chapter.chapterIndex,
            paragraphIndex: destParagraph,
            rawCharOffset: 0,
          });
          pendingAnchorRef.current = {
            paragraphIndex: record.paragraphIndex,
            rawCharOffset: record.rawCharOffset,
          };
          const matchedBm = bookmarks.some(
            (b) => b.chapterIndex === record.chapterIndex && b.paragraphIndex === record.paragraphIndex
          );
          setIsBookmarkedHere(matchedBm);
        }

        content.style.transition = shouldAnimate ? 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none';
        content.style.transform = `translate3d(${-nextPage * stride}px, 0, 0)`;

        if (shouldAnimate) {
          animTimerRef.current = window.setTimeout(() => {
            if (contentRef.current) contentRef.current.style.transition = 'none';
            const refined = persistCurrentAnchorSync();
            if (refined) {
              pendingAnchorRef.current = {
                paragraphIndex: refined.paragraphIndex,
                rawCharOffset: refined.rawCharOffset,
              };
            }
          }, 240);
        } else {
          const saved = persistCurrentAnchorSync();
          if (saved) {
            pendingAnchorRef.current = {
              paragraphIndex: saved.paragraphIndex,
              rawCharOffset: saved.rawCharOffset,
            };
          }
        }
      }
    },
    [
      book.chapterCount,
      book.id,
      bookmarks,
      chapter,
      chapterIndex,
      findFirstParagraphOnHorizontalPage,
      isVertical,
      pageCount,
      persistCurrentAnchorSync,
      updatePageIdx,
      verticalStops,
    ]
  );

  // Unified Tap + Interactive Swipe Gesture Handlers (used on tap-gesture-layer in Tap mode, and canvas in Scroll mode)
  const handleGesturePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    pointerDragRef.current = {
      x: e.clientX,
      y: e.clientY,
      time: performance.now(),
      pointerId: e.pointerId,
      swiping: false,
      lastDx: 0,
    };
    if (isTap) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // synthetic mouse events in tests may not support capture
      }
      if (!isVertical && contentRef.current && !overlayOpen) {
        if (animTimerRef.current) {
          window.clearTimeout(animTimerRef.current);
          animTimerRef.current = null;
        }
        contentRef.current.style.transition = 'none';
      }
    }
  };

  const handleGesturePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isTap) return;
    const drag = pointerDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag.lastDx = dx;

    if (!drag.swiping && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.1) {
      drag.swiping = true;
    }

    // Live 1:1 finger-following slide in horizontal tap mode
    if (drag.swiping && !overlayOpen && !isVertical && contentRef.current) {
      const curPage = pageIdxRef.current;
      const stride = pageStrideRef.current;
      const atStartEdge = curPage === 0 && dx > 0;
      const atEndEdge = curPage >= pageCount - 1 && dx < 0;
      const visualDx = atStartEdge || atEndEdge ? dx * 0.32 : dx;
      contentRef.current.style.transform = `translate3d(${-curPage * stride + visualDx}px, 0, 0)`;
    }
  };

  const finishGesture = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const drag = pointerDragRef.current;
    pointerDragRef.current = null;
    if (!drag) return;

    if (isTap) {
      try {
        if (e.currentTarget.hasPointerCapture?.(drag.pointerId)) {
          e.currentTarget.releasePointerCapture(drag.pointerId);
        }
      } catch {
        // ignore
      }
    }

    const vp = viewportRef.current;
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    const dist = Math.hypot(dx, dy);

    if (isTap) {
      if (cancelled || drag.swiping) {
        if (overlayOpen) {
          setOverlayOpen(false);
          if (!isVertical && contentRef.current) {
            contentRef.current.style.transition = prefersReducedMotion()
              ? 'none'
              : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)';
            contentRef.current.style.transform = `translate3d(${-pageIdxRef.current * pageStrideRef.current}px, 0, 0)`;
          }
          return;
        }
        const stride = pageStrideRef.current || rect.width;
        const dt = Math.max(1, performance.now() - drag.time);
        const velocity = Math.abs(dx) / dt; // px/ms
        const crossed = !cancelled && (Math.abs(dx) >= stride * 0.16 || (Math.abs(dx) >= 24 && velocity >= 0.35));

        if (crossed) {
          if (isVertical) {
            // Vertical-RL: pages flow right-to-left, so swiping right pulls next page into view
            goToPage(dx > 0 ? pageIdxRef.current + 1 : pageIdxRef.current - 1, true);
          } else {
            // Horizontal-TB: swipe left = next page, swipe right = prev page
            goToPage(dx < 0 ? pageIdxRef.current + 1 : pageIdxRef.current - 1, true);
          }
        } else if (!isVertical && contentRef.current) {
          // Snap smoothly back to current page
          contentRef.current.style.transition = prefersReducedMotion()
            ? 'none'
            : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)';
          contentRef.current.style.transform = `translate3d(${-pageIdxRef.current * stride}px, 0, 0)`;
        }
        return;
      }

      if (dist >= 10) return;
      const relX = (e.clientX - rect.left) / rect.width;
      if (relX >= 0.3 && relX <= 0.7) {
        setOverlayOpen((o) => !o);
      } else if (relX < 0.3) {
        if (overlayOpen) {
          setOverlayOpen(false);
        } else {
          // Left 30%: Prev in horizontal-tb, Next in vertical-rl
          goToPage(isVertical ? pageIdxRef.current + 1 : pageIdxRef.current - 1, true);
        }
      } else {
        if (overlayOpen) {
          setOverlayOpen(false);
        } else {
          // Right 30%: Next in horizontal-tb, Prev in vertical-rl
          goToPage(isVertical ? pageIdxRef.current - 1 : pageIdxRef.current + 1, true);
        }
      }
    } else {
      // Continuous scroll mode: tap in center 60% toggles floating overlay
      if (cancelled || dist >= 10) return;
      const relY = (e.clientY - rect.top) / rect.height;
      if (relY >= 0.2 && relY <= 0.8) {
        setOverlayOpen((o) => !o);
      }
    }
  };

  const handleScroll = () => {
    if (isTap) return;
    if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = window.setTimeout(() => {
      persistCurrentAnchorSync();
    }, 180);
  };

  // Capture live anchor before switching mode, direction, or preset
  const captureBeforeMutate = () => {
    const cur = persistCurrentAnchorSync();
    if (cur) {
      pendingAnchorRef.current = {
        paragraphIndex: cur.paragraphIndex,
        rawCharOffset: cur.rawCharOffset,
      };
    }
  };

  const handleToggleBookmark = async () => {
    if (!chapter) return;
    const cur = persistCurrentAnchorSync();
    const pIdx = cur?.paragraphIndex ?? 0;
    const excerpt = chapter.blocks[pIdx]?.text ?? chapter.title;
    const res = await store.toggleBookmark({
      bookId: book.id,
      chapterIndex: chapter.chapterIndex,
      paragraphIndex: pIdx,
      rawCharOffset: cur?.rawCharOffset ?? 0,
      chapterTitle: chapter.title,
      excerpt,
    });
    setIsBookmarkedHere(res.saved);
    await refreshBookmarks();
    showToast(res.saved ? '已加入書籤' : '已移除書籤');
  };

  const handleJumpChapter = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(book.chapterCount - 1, nextIdx));
    pendingAnchorRef.current = { paragraphIndex: 0, rawCharOffset: 0 };
    setChapterIndex(clamped);
    store.saveAnchorSync({
      bookId: book.id,
      chapterIndex: clamped,
      paragraphIndex: 0,
      rawCharOffset: 0,
    });
  };

  const handleJumpBookmark = (bm: Bookmark) => {
    pendingAnchorRef.current = {
      paragraphIndex: bm.paragraphIndex,
      rawCharOffset: bm.rawCharOffset,
    };
    if (bm.chapterIndex !== chapterIndex) {
      setChapterIndex(bm.chapterIndex);
    } else {
      layoutAndRestoreAnchor();
    }
  };

  const currentLeftMaskWidth =
    isTap && isVertical ? (verticalStops[pageIdx]?.leftMaskWidth ?? recipe.marginPx) : 0;

  const sampleParagraph =
    chapter?.blocks.find((b) => b.type === 'p')?.text ??
    '“這不是單純的巧合。”克萊恩將手杖輕靠在書桌邊緣，指尖拂過泛黃的羊皮紙。';

  const pillClass = isDark ? 'glass-pill-dark text-[#E2E6DE]' : 'glass-pill text-[#18202C]';

  return (
    <div
      data-testid="reader-root"
      className="fixed inset-0 overflow-hidden pr-no-callout"
      style={{ backgroundColor: recipe.theme.bg, color: recipe.theme.ink }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Full-Screen Non-Shrinking Reading Canvas */}
      <div
        ref={viewportRef}
        data-testid="reader-viewport"
        data-writing-direction={recipe.writingDirection}
        data-reading-mode={readingMode}
        data-page-index={pageIdx}
        data-page-count={pageCount}
        onClick={() => {}}
        onPointerDown={!isTap ? handleGesturePointerDown : undefined}
        onPointerUp={!isTap ? (e) => finishGesture(e, false) : undefined}
        onPointerCancel={!isTap ? (e) => finishGesture(e, true) : undefined}
        onScroll={handleScroll}
        className="w-full h-full no-scrollbar relative pr-no-callout"
        style={{
          overflowX: isTap ? 'hidden' : isVertical ? 'auto' : 'hidden',
          overflowY: isTap ? 'hidden' : isVertical ? 'hidden' : 'auto',
          writingMode: isVertical ? 'vertical-rl' : 'horizontal-tb',
          fontFamily: fontStackFor(recipe.fontFamily),
          fontSize: `${recipe.fontSizePx}px`,
          lineHeight: recipe.lineHeight,
        }}
      >
        <div
          key={chapter?.chapterIndex ?? 'loading'}
          ref={contentRef}
          data-testid="reader-content"
          className={`${isVertical ? 'pr-prose-vertical' : 'pr-prose'} pr-chapter-enter`}
          style={
            isTap && !isVertical
              ? {
                  // Zero-drift exact integer multi-column: columnWidth + columnGap === pageStride
                  // Translated via translate3d so the final page never clamps against missing trailing padding-right
                  width: `${pageStride}px`,
                  height: '100%',
                  columnFill: 'auto',
                  columnWidth: `${Math.max(120, pageStride - 2 * recipe.marginPx)}px`,
                  columnGap: `${2 * recipe.marginPx}px`,
                  paddingTop: '48px',
                  paddingBottom: '36px',
                  paddingLeft: `${recipe.marginPx}px`,
                  paddingRight: `${recipe.marginPx}px`,
                  boxSizing: 'border-box',
                  transform: `translate3d(${-pageIdx * pageStride}px, 0, 0)`,
                  willChange: 'transform',
                }
              : isTap && isVertical
                ? {
                    // Normal vertical-rl block flow (no multi-column) + trailing block-end padding so final short page never clamps
                    height: '100%',
                    paddingTop: '48px',
                    paddingBottom: '36px',
                    paddingRight: `${recipe.marginPx}px`,
                    paddingLeft: `calc(100vw - ${recipe.marginPx}px)`,
                    boxSizing: 'border-box',
                    transform: 'none',
                  }
                : {
                    paddingTop: '48px',
                    paddingBottom: '64px',
                    paddingLeft: `${recipe.marginPx}px`,
                    paddingRight: `${recipe.marginPx}px`,
                    boxSizing: 'border-box',
                    height: isVertical ? '100%' : 'auto',
                    transform: 'none',
                  }
          }
        >
          {chapter?.blocks.map((block, idx) => {
            if (block.type === 'h') {
              return (
                <h2 key={idx} data-p-idx={idx}>
                  {block.text}
                </h2>
              );
            }
            if (block.type === 'quote') {
              return (
                <blockquote key={idx} data-p-idx={idx}>
                  {block.text}
                </blockquote>
              );
            }
            return (
              <p key={idx} data-p-idx={idx}>
                {block.text}
              </p>
            );
          })}

          {/* Inline chapter boundary nav for continuous scroll mode */}
          {!isTap && chapter && (
            <div
              className={`flex items-center justify-center gap-4 py-8 ${
                isVertical ? 'px-8' : 'w-full'
              }`}
              style={{ writingMode: 'horizontal-tb' }}
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
            >
              {chapterIndex > 0 && (
                <button
                  type="button"
                  onClick={() => handleJumpChapter(chapterIndex - 1)}
                  className="px-4 py-2 rounded-full border border-current/20 text-[13px] font-semibold cursor-pointer"
                >
                  上一章
                </button>
              )}
              {chapterIndex + 1 < book.chapterCount && (
                <button
                  type="button"
                  onClick={() => handleJumpChapter(chapterIndex + 1)}
                  className="px-5 py-2 rounded-full bg-[#2F6CA3] text-white text-[13px] font-semibold cursor-pointer"
                >
                  下一章
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Vertical-RL Tap Mode Masks: Fixed Right Margin Mask + Per-Page Dynamic Left Mask (marginPx + rem) */}
      {isTap && isVertical && (
        <>
          <div
            data-testid="vertical-right-mask"
            className="fixed top-0 right-0 bottom-0 pointer-events-none z-10"
            style={{ width: `${recipe.marginPx}px`, backgroundColor: recipe.theme.bg }}
          />
          <div
            data-testid="vertical-left-mask"
            className="fixed top-0 left-0 bottom-0 pointer-events-none z-10"
            style={{ width: `${currentLeftMaskWidth}px`, backgroundColor: recipe.theme.bg }}
          />
        </>
      )}

      {/* Transparent Tap & Swipe Gesture Layer (Tap mode only):
          Contains ZERO text nodes + has click handler + touch-action: none so Android Chrome
          Touch-to-Search (bottom Google bar) and iOS Lookup callouts can NEVER fire on reading taps. */}
      {isTap && (
        <div
          ref={gestureLayerRef}
          data-testid="tap-gesture-layer"
          aria-label="閱讀翻頁操作區"
          onClick={() => {}}
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={handleGesturePointerDown}
          onPointerMove={handleGesturePointerMove}
          onPointerUp={(e) => finishGesture(e, false)}
          onPointerCancel={(e) => finishGesture(e, true)}
          className="fixed inset-0 z-20 pr-no-callout"
          style={{ touchAction: 'none' }}
        />
      )}

      {/* Subtle top running header (chapter title only — zero anchor debug text) */}
      <div
        className="fixed top-2.5 left-5 right-5 flex items-center justify-between text-[11px] pointer-events-none z-15"
        style={{ color: recipe.theme.muted, opacity: overlayOpen ? 0 : 0.72 }}
      >
        <span className="truncate max-w-[70%]">{chapter?.title ?? book.chapterTitles[chapterIndex]}</span>
        <span>
          {isTap ? `${pageIdx + 1}/${pageCount}` : `${Math.round(((chapterIndex + 1) / book.chapterCount) * 100)}%`}
        </span>
      </div>

      {/* Floating Frosted Glass Top Pill (Layer 1) */}
      <div
        data-testid="floating-top-pill"
        className={`fixed top-3 left-3.5 right-3.5 max-w-md mx-auto h-12 px-4 rounded-full flex items-center justify-between z-30 transition-all duration-200 ${pillClass} ${
          overlayOpen ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-3 pointer-events-none'
        }`}
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          data-testid="back-to-library"
          onClick={() => {
            persistCurrentAnchorSync();
            onBackToLibrary();
          }}
          className="text-[13px] font-semibold px-1 py-1 cursor-pointer"
        >
          ← 書架
        </button>
        <span className="text-[14px] font-semibold truncate max-w-[180px]">{book.title}</span>
        <button
          type="button"
          data-testid="bookmark-toggle-btn"
          aria-label="書籤"
          onClick={() => void handleToggleBookmark()}
          className={`w-9 h-9 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
            isBookmarkedHere ? 'text-[#2F6CA3]' : ''
          }`}
        >
          <svg
            width="17"
            height="17"
            viewBox="0 0 24 24"
            fill={isBookmarkedHere ? 'currentColor' : 'none'}
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
          </svg>
        </button>
      </div>

      {/* Floating Frosted Glass Bottom Capsule (Layer 1 — ONLY Scrub + 4 Preset Chips + 3 Nav Buttons) */}
      <div
        data-testid="floating-bottom-pill"
        className={`fixed bottom-4 left-3.5 right-3.5 max-w-md mx-auto rounded-[26px] p-4 flex flex-col gap-3 z-30 transition-all duration-200 ${pillClass} ${
          overlayOpen ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4 pointer-events-none'
        }`}
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
      >
        {/* Chapter Scrub */}
        <div className="flex items-center gap-3 text-[12px]" style={{ color: isDark ? '#9DA49A' : '#6C7787' }}>
          <button
            type="button"
            disabled={chapterIndex === 0}
            onClick={() => handleJumpChapter(chapterIndex - 1)}
            className="disabled:opacity-35 cursor-pointer font-medium"
          >
            上一章
          </button>
          <input
            type="range"
            min={0}
            max={Math.max(0, book.chapterCount - 1)}
            value={chapterIndex}
            onChange={(e) => handleJumpChapter(Number(e.target.value))}
            className="flex-1 accent-[#2F6CA3] h-1"
          />
          <button
            type="button"
            disabled={chapterIndex >= book.chapterCount - 1}
            onClick={() => handleJumpChapter(chapterIndex + 1)}
            className="disabled:opacity-35 cursor-pointer font-medium"
          >
            下一章
          </button>
        </div>

        {/* 4 Pinned Preset Chips */}
        <div className="grid grid-cols-4 gap-1.5">
          {pinnedPresets.slice(0, 4).map((preset) => {
            const active = preset.id === recipe.id;
            return (
              <button
                key={preset.id}
                type="button"
                data-testid={`preset-chip-${preset.id}`}
                onClick={() => {
                  captureBeforeMutate();
                  onSelectPreset(preset.id);
                }}
                className={`py-2 px-1 rounded-full text-[11.5px] font-semibold truncate cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#2F6CA3] text-white'
                    : isDark
                      ? 'bg-white/10 text-[#DCE0D8]'
                      : 'bg-[#18202C]/[0.06] text-[#18202C]'
                }`}
              >
                {preset.name}
              </button>
            );
          })}
        </div>

        {/* 3 Core Navigation Actions */}
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            data-testid="open-toc-btn"
            onClick={() => setDrawerTab('toc')}
            className={`py-2.5 rounded-2xl text-[12.5px] font-semibold cursor-pointer flex items-center justify-center gap-1.5 ${
              isDark ? 'bg-white/10 text-[#DCE0D8]' : 'bg-[#18202C]/[0.06] text-[#18202C]'
            }`}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <line x1="4" y1="7" x2="20" y2="7" />
              <line x1="4" y1="12" x2="20" y2="12" />
              <line x1="4" y1="17" x2="14" y2="17" />
            </svg>
            <span>目錄</span>
          </button>
          <button
            type="button"
            data-testid="open-bookmarks-btn"
            onClick={() => setDrawerTab('bookmarks')}
            className={`py-2.5 rounded-2xl text-[12.5px] font-semibold cursor-pointer flex items-center justify-center gap-1.5 ${
              isDark ? 'bg-white/10 text-[#DCE0D8]' : 'bg-[#18202C]/[0.06] text-[#18202C]'
            }`}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
            </svg>
            <span>書籤</span>
          </button>
          <button
            type="button"
            data-testid="open-settings-btn"
            onClick={() => {
              captureBeforeMutate();
              setSettingsOpen(true);
            }}
            className={`py-2.5 rounded-2xl text-[12.5px] font-semibold cursor-pointer flex items-center justify-center gap-1.5 ${
              isDark ? 'bg-[#6FA3D2] text-[#111512]' : 'bg-[#18202C] text-white'
            }`}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="4" y1="8" x2="20" y2="8" />
              <circle cx="9" cy="8" r="2.2" fill="currentColor" />
              <line x1="4" y1="16" x2="20" y2="16" />
              <circle cx="15" cy="16" r="2.2" fill="currentColor" />
            </svg>
            <span>設定</span>
          </button>
        </div>
      </div>

      {/* Transient Toast */}
      {toast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 px-3.5 py-1.5 rounded-full bg-[#18202C]/90 text-white text-[12px] font-medium shadow-lg pointer-events-none whitespace-nowrap">
          {toast}
        </div>
      )}

      {/* Layer 2: Detail Settings Drawer */}
      <SettingsDrawer
        open={settingsOpen}
        recipe={recipe}
        allPresets={allPresets}
        readingMode={readingMode}
        sampleParagraph={sampleParagraph}
        onClose={() => setSettingsOpen(false)}
        onUpdateRecipe={(patch) => {
          captureBeforeMutate();
          onUpdateRecipe(patch);
        }}
        onChangeReadingMode={(mode) => {
          captureBeforeMutate();
          onChangeReadingMode(mode);
        }}
        onSelectPreset={(id) => {
          captureBeforeMutate();
          onSelectPreset(id);
        }}
        onSaveCustomPreset={onSaveCustomPreset}
        onDeletePreset={onDeletePreset}
        onPinPreset={onPinPreset}
      />

      {/* TOC & Bookmarks Drawer */}
      <TocBookmarkDrawer
        open={drawerTab !== null}
        tab={drawerTab ?? 'toc'}
        book={book}
        currentChapterIndex={chapterIndex}
        bookmarks={bookmarks}
        onSwitchTab={(t) => setDrawerTab(t)}
        onSelectChapter={handleJumpChapter}
        onJumpBookmark={handleJumpBookmark}
        onDeleteBookmark={async (id) => {
          await store.deleteBookmark(id);
          await refreshBookmarks();
        }}
        onClose={() => setDrawerTab(null)}
      />
    </div>
  );
}
