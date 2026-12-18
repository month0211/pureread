import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PRESETS,
  PureReadStore,
  RECIPE_BOUNDS,
  decodeRecipeHash,
  encodeRecipeHash,
} from '../../src/core/store';
import type { ParsedBook } from '../../src/core/types';

function makeSampleBook(title = '測試小說'): ParsedBook {
  return {
    fingerprint: `${title}|1024|deadbeef`,
    title,
    format: 'txt',
    encoding: 'utf-8',
    totalChars: 200,
    chapters: [
      {
        chapterIndex: 0,
        title: '第一章',
        charCount: 100,
        blocks: [
          { type: 'h', text: '第一章' },
          { type: 'p', text: '這是一段測試正文，確認分章懶載入與錨點記錄。' },
        ],
      },
      {
        chapterIndex: 1,
        title: '第二章',
        charCount: 100,
        blocks: [
          { type: 'h', text: '第二章' },
          { type: 'p', text: '第二章的內容段落。' },
        ],
      },
    ],
  };
}

describe('store.ts — Single-owner storage, dual-write reconciliation, cascading delete & recipes', () => {
  let testStore: PureReadStore;

  beforeEach(() => {
    localStorage.clear();
    testStore = new PureReadStore(`PureReadTest_${Math.random().toString(36).slice(2)}`);
  });

  it('imports book, reads single chapter lazily, detects duplicate fingerprint, and cascading-deletes all traces', async () => {
    const book = await testStore.importBook(makeSampleBook());
    expect(book.chapterCount).toBe(2);

    const dup = await testStore.findBookByFingerprint(book.fingerprint);
    expect(dup?.id).toBe(book.id);

    const ch1 = await testStore.readChapter(book.id, 1);
    expect(ch1?.title).toBe('第二章');

    await testStore.toggleBookmark({
      bookId: book.id,
      chapterIndex: 1,
      paragraphIndex: 1,
      rawCharOffset: 5,
      chapterTitle: '第二章',
      excerpt: '第二章的內容段落。',
    });
    expect(await testStore.listBookmarks(book.id)).toHaveLength(1);

    await testStore.deleteBook(book.id);
    expect(await testStore.getBook(book.id)).toBeUndefined();
    expect(await testStore.readChapter(book.id, 0)).toBeUndefined();
    expect(await testStore.listBookmarks(book.id)).toHaveLength(0);
    expect(testStore.readLocalAnchor(book.id)).toBeNull();
  });

  it('reconciles localStorage vs IndexedDB by picking higher (seq, updatedAt) and healing the lagging store', async () => {
    const book = await testStore.importBook(makeSampleBook('零掉頁測試'));

    // Simulate background kill where sync localStorage succeeded at seq=5 but async IndexedDB lagged at seq=2
    await testStore.db.progress.put({
      bookId: book.id,
      chapterIndex: 0,
      paragraphIndex: 1,
      rawCharOffset: 10,
      seq: 2,
      updatedAt: 1000,
    });
    localStorage.setItem(
      `pureread:anchor:${book.id}`,
      JSON.stringify({
        bookId: book.id,
        chapterIndex: 1,
        paragraphIndex: 1,
        rawCharOffset: 42,
        seq: 5,
        updatedAt: 2000,
      })
    );

    const reconciled = await testStore.reconcileAnchor(book.id);
    expect(reconciled.chapterIndex).toBe(1);
    expect(reconciled.rawCharOffset).toBe(42);
    expect(reconciled.seq).toBe(5);

    // Lagging IndexedDB must now be healed to seq=5
    const healedDb = await testStore.db.progress.get(book.id);
    expect(healedDb?.seq).toBe(5);
    expect(healedDb?.rawCharOffset).toBe(42);
  });

  it('degrades gracefully when localStorage throws QuotaExceededError', async () => {
    const book = await testStore.importBook(makeSampleBook('滿額測試'));
    const setItemSpy = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });

    const { record, storageWarning } = testStore.saveAnchorSync({
      bookId: book.id,
      chapterIndex: 1,
      paragraphIndex: 1,
      rawCharOffset: 12,
    });

    expect(storageWarning).toBeTruthy();
    expect(record.chapterIndex).toBe(1);
    setItemSpy.mockRestore();
  });

  it('encodes, validates, and clamps shared #recipe= URLs and maintains exact 4-slot Layer-1 pinning', async () => {
    const hash = encodeRecipeHash(DEFAULT_PRESETS[3]);
    expect(hash.startsWith('#recipe=')).toBe(true);

    const decoded = decodeRecipeHash(hash);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.recipe.writingDirection).toBe('vertical-rl');
      expect(decoded.clampedFields).toHaveLength(0);
    }

    // Out-of-range malicious recipe must clamp cleanly
    const jsonBytes = new TextEncoder().encode(
      JSON.stringify({
        v: 1,
        n: '極端配方',
        t: { bg: 'javascript:alert(1)', ink: '#111111', muted: '#555555', surface: '#ffffff', accent: '#2F6CA3' },
        ff: 'comic-sans',
        fs: 999,
        lh: 0.1,
        mg: -50,
        wd: 'diagonal',
        s2: 'invalid',
        nq: true,
      })
    );
    let bin = '';
    for (let i = 0; i < jsonBytes.length; i++) bin += String.fromCharCode(jsonBytes[i]);
    const extremePayload = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const clamped = decodeRecipeHash(`#recipe=${extremePayload}`);
    expect(clamped.ok).toBe(true);
    if (clamped.ok) {
      expect(clamped.recipe.fontSizePx).toBe(RECIPE_BOUNDS.fontSizePx.max);
      expect(clamped.recipe.lineHeight).toBe(RECIPE_BOUNDS.lineHeight.min);
      expect(clamped.recipe.marginPx).toBe(RECIPE_BOUNDS.marginPx.min);
      expect(clamped.recipe.theme.bg).toBe(DEFAULT_PRESETS[0].theme.bg);
      expect(clamped.clampedFields.length).toBeGreaterThanOrEqual(5);
    }

    // Corrupt recipe hash rejected cleanly
    expect(decodeRecipeHash('#recipe=%%%broken%%%').ok).toBe(false);

    // Pinning custom recipe to slot 1 preserves exactly 4 pinned Layer-1 slots
    await testStore.ensureSeedPresets();
    const custom = await testStore.createCustomPreset('我的夜讀', DEFAULT_PRESETS[2]);
    await testStore.pinPresetToSlot(custom.id, 1);
    const pinned = await testStore.getPinnedPresets();
    expect(pinned).toHaveLength(4);
    expect(pinned[1].id).toBe(custom.id);
  });
});
