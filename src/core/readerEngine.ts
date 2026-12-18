import type {
  AnchorInput,
  Chapter,
  ChapterBlock,
  FontFamilyKey,
  S2twMode,
  TransformOpts,
  TransformedChapter,
  WritingDirection,
} from './types';

// --- Non-Destructive Render-Time Text Pipeline (Lazy OpenCC + Quote Normalization + LRU(3)) ---

type ConverterFn = (text: string) => string;

const converterPromiseCache = new Map<Exclude<S2twMode, 'off'>, Promise<ConverterFn>>();
const chapterTransformLru = new Map<string, TransformedChapter>();
const MAX_LRU_ENTRIES = 3;

export function normalizeQuotesText(text: string): string {
  // Replace curly/straight Chinese dialogue quotes with Taiwan corner brackets 「」 and 『』
  let out = text.replace(/“/g, '「').replace(/”/g, '」').replace(/‘/g, '『').replace(/’/g, '』');
  // Pairwise straight double-quote fallback
  if (out.includes('"')) {
    let open = true;
    out = out.replace(/"/g, () => {
      const ch = open ? '「' : '」';
      open = !open;
      return ch;
    });
  }
  return out;
}

async function loadOpenCCConverter(mode: Exclude<S2twMode, 'off'>): Promise<ConverterFn> {
  const cached = converterPromiseCache.get(mode);
  if (cached) return cached;

  const promise = (async () => {
    try {
      // Dynamically code-split opencc-js so initial PWA bundle stays <150KB gzip
      const OpenCC = await import('opencc-js');
      const toProfile = mode === 's2twp' ? 'twp' : 'tw';
      return OpenCC.Converter({ from: 'cn', to: toProfile }) as ConverterFn;
    } catch {
      // Offline uncached fallback: identity transform rather than crashing reader
      return (s: string) => s;
    }
  })();

  converterPromiseCache.set(mode, promise);
  return promise;
}

export async function transformBlocks(
  blocks: ChapterBlock[],
  opts: TransformOpts
): Promise<ChapterBlock[]> {
  const convert: ConverterFn | null =
    opts.s2twMode === 'off' ? null : await loadOpenCCConverter(opts.s2twMode);

  return blocks.map((b) => {
    let text = b.text;
    if (convert) text = convert(text);
    if (opts.normalizeQuotes) text = normalizeQuotesText(text);
    return { type: b.type, text };
  });
}

function lruKey(bookId: string, chapterIndex: number, opts: TransformOpts): string {
  return `${bookId}:${chapterIndex}:${opts.s2twMode}:${opts.normalizeQuotes ? 1 : 0}`;
}

export async function transformChapter(
  chapter: Chapter,
  opts: TransformOpts
): Promise<TransformedChapter> {
  const key = lruKey(chapter.bookId, chapter.chapterIndex, opts);
  const hit = chapterTransformLru.get(key);
  if (hit) {
    // Refresh LRU recency
    chapterTransformLru.delete(key);
    chapterTransformLru.set(key, hit);
    return hit;
  }

  const convert: ConverterFn | null =
    opts.s2twMode === 'off' ? null : await loadOpenCCConverter(opts.s2twMode);

  const transformOne = (raw: string) => {
    let t = convert ? convert(raw) : raw;
    if (opts.normalizeQuotes) t = normalizeQuotesText(t);
    return t;
  };

  const result: TransformedChapter = {
    bookId: chapter.bookId,
    chapterIndex: chapter.chapterIndex,
    title: transformOne(chapter.title),
    blocks: chapter.blocks.map((b) => ({ type: b.type, text: transformOne(b.text) })),
    rawBlocks: chapter.blocks,
  };

  chapterTransformLru.set(key, result);
  while (chapterTransformLru.size > MAX_LRU_ENTRIES) {
    const oldestKey = chapterTransformLru.keys().next().value;
    if (oldestKey !== undefined) chapterTransformLru.delete(oldestKey);
    else break;
  }

  return result;
}

export function clearTransformCache(): void {
  chapterTransformLru.clear();
}

export function getTransformCacheSize(): number {
  return chapterTransformLru.size;
}

// --- Proportional Canonical Offset Mapping (Immune to s2twp length deltas) ---

export function domOffsetToRawOffset(domOffset: number, domLen: number, rawLen: number): number {
  if (rawLen <= 0 || domOffset <= 0) return 0;
  if (domLen <= 0) return 0;
  if (domLen === rawLen) return Math.min(rawLen, Math.max(0, Math.round(domOffset)));
  const ratio = Math.min(1, Math.max(0, domOffset / domLen));
  return Math.min(rawLen, Math.round(ratio * rawLen));
}

export function rawOffsetToDomOffset(rawOffset: number, rawLen: number, domLen: number): number {
  if (domLen <= 0 || rawOffset <= 0) return 0;
  if (rawLen <= 0) return 0;
  if (domLen === rawLen) return Math.min(domLen, Math.max(0, Math.round(rawOffset)));
  const ratio = Math.min(1, Math.max(0, rawOffset / rawLen));
  return Math.min(domLen, Math.round(ratio * domLen));
}

// --- Cross-Browser vertical-rl Scroll Sign Normalization ---

export type VerticalScrollType = 'negative' | 'reverse';

let cachedVerticalScrollType: VerticalScrollType | null = null;

export function detectVerticalScrollType(): VerticalScrollType {
  if (cachedVerticalScrollType) return cachedVerticalScrollType;
  if (typeof document === 'undefined') return 'negative';

  const outer = document.createElement('div');
  outer.style.cssText =
    'position:fixed;top:-9999px;left:-9999px;width:40px;height:40px;overflow-x:scroll;writing-mode:vertical-rl;visibility:hidden;';
  const inner = document.createElement('div');
  inner.style.cssText = 'width:120px;height:40px;';
  outer.appendChild(inner);
  document.body.appendChild(outer);

  outer.scrollLeft = 0;
  outer.scrollLeft = -10;
  const type: VerticalScrollType = outer.scrollLeft < 0 ? 'negative' : 'reverse';
  document.body.removeChild(outer);
  cachedVerticalScrollType = type;
  return type;
}

/**
 * Logical scroll offset in vertical-rl is always >= 0, where 0 is the right-hand start of the chapter
 * and larger positive numbers advance leftward toward subsequent pages.
 */
export function getVerticalLogicalScroll(el: HTMLElement): number {
  const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
  if (maxScroll === 0) return 0;
  const sign = detectVerticalScrollType();
  if (sign === 'negative') {
    return Math.max(0, -el.scrollLeft);
  }
  return Math.max(0, maxScroll - el.scrollLeft);
}

export function setVerticalLogicalScroll(el: HTMLElement, logicalOffset: number, smooth = false): void {
  const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
  const clamped = Math.max(0, Math.min(maxScroll, logicalOffset));
  const sign = detectVerticalScrollType();
  const targetLeft = sign === 'negative' ? -clamped : maxScroll - clamped;
  if (smooth && typeof el.scrollTo === 'function') {
    el.scrollTo({ left: targetLeft, behavior: 'smooth' });
  } else {
    el.scrollLeft = targetLeft;
  }
}

// --- 3-Tier Writing-Mode-Aware Viewport Anchor Probing ---

interface PointCaretResult {
  node: Node;
  offset: number;
}

function caretAtPoint(x: number, y: number): PointCaretResult | null {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };

  if (typeof doc.caretPositionFromPoint === 'function') {
    const pos = doc.caretPositionFromPoint(x, y);
    if (pos?.offsetNode) return { node: pos.offsetNode, offset: pos.offset };
  }
  if (typeof doc.caretRangeFromPoint === 'function') {
    const range = doc.caretRangeFromPoint(x, y);
    if (range?.startContainer) return { node: range.startContainer, offset: range.startOffset };
  }
  return null;
}

function findBlockHost(node: Node | null, container: HTMLElement): HTMLElement | null {
  let cur: Node | null = node;
  while (cur && cur !== container) {
    if (cur instanceof HTMLElement && cur.hasAttribute('data-p-idx')) {
      return cur;
    }
    cur = cur.parentNode;
  }
  return null;
}

export function probeVisibleAnchor(params: {
  container: HTMLElement;
  bookId: string;
  chapterIndex: number;
  writingDirection: WritingDirection;
  marginPx: number;
  rawBlocks: ChapterBlock[];
  renderedBlocks: ChapterBlock[];
}): AnchorInput {
  const { container, bookId, chapterIndex, writingDirection, marginPx, rawBlocks, renderedBlocks } = params;
  const rect = container.getBoundingClientRect();
  const isVertical = writingDirection === 'vertical-rl';

  // Logical (inline-start, block-start) probe grid: top-left for horizontal-tb, top-right for vertical-rl
  const xOffsets = isVertical
    ? [rect.right - marginPx - 14, rect.right - marginPx - 42, rect.right - marginPx - 76]
    : [rect.left + marginPx + 14, rect.left + marginPx + 48, rect.left + marginPx + 88];
  const yOffsets = [rect.top + 58, rect.top + 88, rect.top + 128, rect.top + 178];

  const isHostVisibleInViewport = (el: HTMLElement): boolean => {
    const rects = el.getClientRects();
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      if (r.width <= 0 || r.height <= 0) continue;
      const horizVisible = r.left < rect.right - marginPx + 4 && r.right > rect.left + marginPx - 4;
      const vertVisible = r.bottom > rect.top + 8 && r.top < rect.bottom - 8;
      if (isVertical ? horizVisible : horizVisible && vertVisible) {
        return true;
      }
    }
    return false;
  };

  // Tier 1 & Tier 2: caretPositionFromPoint / caretRangeFromPoint
  for (const y of yOffsets) {
    for (const x of xOffsets) {
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue;
      const hit = caretAtPoint(x, y);
      if (!hit) continue;
      const host = findBlockHost(hit.node, container);
      if (!host || !isHostVisibleInViewport(host)) continue;
      const pIdx = Number(host.getAttribute('data-p-idx'));
      if (!Number.isFinite(pIdx) || pIdx < 0 || pIdx >= rawBlocks.length) continue;

      const domLen = renderedBlocks[pIdx]?.text.length ?? host.textContent?.length ?? 0;
      const rawLen = rawBlocks[pIdx]?.text.length ?? 0;
      const rawCharOffset = domOffsetToRawOffset(hit.offset, domLen, rawLen);
      return { bookId, chapterIndex, paragraphIndex: pIdx, rawCharOffset };
    }
  }

  // Tier 3: Fallback client-rect scan over [data-p-idx] elements inside viewport
  const blockEls = container.querySelectorAll<HTMLElement>('[data-p-idx]');
  for (let i = 0; i < blockEls.length; i++) {
    const el = blockEls[i];
    if (isHostVisibleInViewport(el)) {
      const pIdx = Number(el.getAttribute('data-p-idx'));
      if (Number.isFinite(pIdx)) {
        return { bookId, chapterIndex, paragraphIndex: pIdx, rawCharOffset: 0 };
      }
    }
  }

  return { bookId, chapterIndex, paragraphIndex: 0, rawCharOffset: 0 };
}

// --- 4-Cell Pagination Geometry (Horizontal Multi-Column + Vertical-RL Dynamic Left Mask) ---

export interface VerticalPageStop {
  logicalScrollOffset: number;
  leftMaskWidth: number;
}

export interface VerticalPaginationGeometry {
  stops: VerticalPageStop[];
  pageCount: number;
}

/**
 * Computes exact line-boundary-aligned page stops for writing-mode: vertical-rl tap-to-turn pagination.
 * Ensures no vertical line is sliced at page edges and computes per-page leftMaskWidth = marginPx + rem
 * so adjacent next-page lines never bleed into the unmasked remainder.
 */
export function computeVerticalLineStops(
  lineRects: Array<{ left: number; right: number }>,
  contentRightEdge: number,
  viewportWidth: number,
  marginPx: number
): VerticalPaginationGeometry {
  const innerWidth = Math.max(40, viewportWidth - 2 * marginPx);
  if (lineRects.length === 0) {
    return { stops: [{ logicalScrollOffset: 0, leftMaskWidth: marginPx }], pageCount: 1 };
  }

  // Deduplicate vertical line columns by right-to-left distance from contentRightEdge
  const cols = lineRects
    .map((r) => ({
      startFromRight: Math.max(0, contentRightEdge - r.right),
      endFromRight: Math.max(0, contentRightEdge - r.left),
    }))
    .filter((c) => c.endFromRight > c.startFromRight)
    .sort((a, b) => a.startFromRight - b.startFromRight);

  // Merge overlapping rects belonging to the same vertical line column
  const merged: Array<{ startFromRight: number; endFromRight: number }> = [];
  for (const col of cols) {
    const last = merged[merged.length - 1];
    if (last && col.startFromRight < last.endFromRight - 2) {
      last.endFromRight = Math.max(last.endFromRight, col.endFromRight);
    } else {
      merged.push({ ...col });
    }
  }

  if (merged.length === 0) {
    return { stops: [{ logicalScrollOffset: 0, leftMaskWidth: marginPx }], pageCount: 1 };
  }

  const stops: VerticalPageStop[] = [];
  let idx = 0;

  while (idx < merged.length) {
    const pageStart = merged[idx].startFromRight;
    let pageEnd = merged[idx].endFromRight;
    let nextIdx = idx + 1;

    while (nextIdx < merged.length && merged[nextIdx].endFromRight - pageStart <= innerWidth + 0.5) {
      pageEnd = merged[nextIdx].endFromRight;
      nextIdx++;
    }

    const pageContentWidth = Math.min(innerWidth, Math.max(0, pageEnd - pageStart));
    const rem = Math.max(0, innerWidth - pageContentWidth);
    // Align pageStart to the inner right margin (content already has padding-right: marginPx)
    const logicalScrollOffset = Math.max(0, Math.round(pageStart));
    const leftMaskWidth = Math.ceil(marginPx + rem);

    stops.push({ logicalScrollOffset, leftMaskWidth });
    idx = nextIdx;
  }

  return { stops, pageCount: stops.length };
}

export function measureVerticalPagination(
  scrollContainer: HTMLElement,
  contentEl: HTMLElement,
  marginPx: number
): VerticalPaginationGeometry {
  const viewportWidth = scrollContainer.clientWidth;
  if (viewportWidth <= 0) {
    return { stops: [{ logicalScrollOffset: 0, leftMaskWidth: marginPx }], pageCount: 1 };
  }

  const contentRect = contentEl.getBoundingClientRect();
  // Account for padding-right: marginPx so startFromRight = 0 aligns with the first inner line
  const innerRightEdge = contentRect.right - marginPx;

  const rects: Array<{ left: number; right: number }> = [];
  const blockEls = contentEl.querySelectorAll<HTMLElement>('[data-p-idx]');

  for (let i = 0; i < blockEls.length; i++) {
    const el = blockEls[i];
    const range = document.createRange();
    range.selectNodeContents(el);
    const clientRects = range.getClientRects();
    for (let j = 0; j < clientRects.length; j++) {
      const cr = clientRects[j];
      if (cr.width > 1 && cr.height > 1) {
        rects.push({ left: cr.left, right: cr.right });
      }
    }
  }

  return computeVerticalLineStops(rects, innerRightEdge, viewportWidth, marginPx);
}

/**
 * Computes exact horizontal multi-column page count.
 * In Blink/WebKit multi-column layout, overflowing columns omit trailing inline-end padding so
 * scrollWidth is (N * stride - marginPx) rather than (N * stride); using ceil((scrollWidth - 2) / stride)
 * returns exact N whether trailing padding is included or omitted.
 */
export function computeHorizontalPageCount(scrollWidth: number, viewportWidth: number): number {
  if (viewportWidth <= 0) return 1;
  return Math.max(1, Math.ceil((scrollWidth - 2) / viewportWidth));
}

export function fontStackFor(key: FontFamilyKey): string {
  if (key === 'serif') return 'var(--pr-font-serif)';
  if (key === 'kai') return 'var(--pr-font-kai)';
  return 'var(--pr-font-sans)';
}
