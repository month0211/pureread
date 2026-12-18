import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearTransformCache,
  computeHorizontalPageCount,
  computeVerticalLineStops,
  domOffsetToRawOffset,
  getTransformCacheSize,
  normalizeQuotesText,
  rawOffsetToDomOffset,
  transformChapter,
} from '../../src/core/readerEngine';
import type { Chapter } from '../../src/core/types';

function makeChapter(idx: number, text: string): Chapter {
  return {
    bookId: 'b1',
    chapterIndex: idx,
    title: `第${idx + 1}章`,
    charCount: text.length,
    blocks: [
      { type: 'h', text: `第${idx + 1}章` },
      { type: 'p', text },
    ],
  };
}

describe('readerEngine.ts — OpenCC LRU(3), quote normalization, proportional anchors & 4-cell pagination math', () => {
  beforeEach(() => {
    clearTransformCache();
  });

  it('normalizes Western quotes to Taiwan corner brackets non-destructively', () => {
    expect(normalizeQuotesText('“這不是巧合，”他說，‘再看看。’')).toBe('「這不是巧合，」他說，『再看看。』');
    expect(normalizeQuotesText('"hello"')).toBe('「hello」');
  });

  it('converts Simplified Chinese to Taiwan Traditional (s2twp) lazily and enforces LRU cap of 3 chapters', async () => {
    const ch0 = await transformChapter(makeChapter(0, '“内存和方便面都要准备。”'), {
      s2twMode: 's2twp',
      normalizeQuotes: true,
    });
    expect(ch0.blocks[1].text).toContain('「');
    expect(ch0.blocks[1].text).toContain('記憶體');
    expect(ch0.blocks[1].text).toContain('泡麵');
    // Raw blocks preserved unmodified
    expect(ch0.rawBlocks[1].text).toContain('内存');

    // Fill cache past 3 chapters — must never exceed LRU cap of 3
    await transformChapter(makeChapter(1, '第二章内容'), { s2twMode: 's2twp', normalizeQuotes: true });
    await transformChapter(makeChapter(2, '第三章内容'), { s2twMode: 's2twp', normalizeQuotes: true });
    await transformChapter(makeChapter(3, '第四章内容'), { s2twMode: 's2twp', normalizeQuotes: true });
    expect(getTransformCacheSize()).toBe(3);
  });

  it('maps canonical rawCharOffset proportionally across s2twp phrase length changes without drift', () => {
    // '内存' (2 chars) -> '記憶體' (3 chars) inside a 20-char vs 23-char paragraph
    const rawOff = domOffsetToRawOffset(12, 24, 20);
    expect(rawOff).toBe(10);
    const backDom = rawOffsetToDomOffset(rawOff, 20, 24);
    expect(backDom).toBe(12);

    // 1:1 exact when lengths match
    expect(domOffsetToRawOffset(7, 20, 20)).toBe(7);
    expect(rawOffsetToDomOffset(0, 20, 24)).toBe(0);
  });

  it('computes line-boundary-aligned vertical-rl page stops with dynamic leftMaskWidth (no sliced columns)', () => {
    // Simulate 12 vertical lines, each 36px wide (fontSize=20, lineHeight=1.8), viewport=390, margin=20 -> innerWidth=350
    // floor(350 / 36) = 9 lines fit per page (324px), leaving rem = 26px -> leftMaskWidth MUST be 20 + 26 = 46px
    const contentRightEdge = 1000;
    const lineRects = Array.from({ length: 12 }, (_, i) => ({
      right: contentRightEdge - i * 36,
      left: contentRightEdge - (i + 1) * 36,
    }));

    const geom = computeVerticalLineStops(lineRects, contentRightEdge, 390, 20);
    expect(geom.pageCount).toBe(2);
    // Page 1: lines 0..8 -> start 0, leftMaskWidth = 20 + (350 - 324) = 46px (blocks line 9 completely!)
    expect(geom.stops[0].logicalScrollOffset).toBe(0);
    expect(geom.stops[0].leftMaskWidth).toBe(46);
    // Page 2: lines 9..11 -> starts cleanly at line 9 (9 * 36 = 324px), remaining 3 lines = 108px
    expect(geom.stops[1].logicalScrollOffset).toBe(324);
    expect(geom.stops[1].leftMaskWidth).toBe(20 + (350 - 108));
  });

  it('computes exact zero-drift horizontal multi-column page count', () => {
    expect(computeHorizontalPageCount(1170, 390)).toBe(3);
    expect(computeHorizontalPageCount(390, 390)).toBe(1);
  });
});
