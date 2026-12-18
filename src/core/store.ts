import Dexie, { type Table } from 'dexie';
import type {
  AnchorInput,
  AnchorRecord,
  BookSummary,
  Bookmark,
  Chapter,
  FontFamilyKey,
  ParsedBook,
  ReaderPreferences,
  RecipeDecodeResult,
  S2twMode,
  TypographyRecipe,
  WritingDirection,
} from './types';

export const RECIPE_BOUNDS = {
  fontSizePx: { min: 14, max: 28, default: 18 },
  lineHeight: { min: 1.4, max: 2.4, default: 1.85 },
  marginPx: { min: 12, max: 40, default: 22 },
} as const;

export const DEFAULT_PRESETS: TypographyRecipe[] = [
  {
    id: 'preset-warm',
    name: '暖紙',
    builtIn: true,
    pinnedSlot: 0,
    theme: {
      bg: '#F6F1E7',
      ink: '#231F1B',
      muted: '#766B5D',
      surface: '#EFE8D9',
      accent: '#2F6CA3',
    },
    fontFamily: 'serif',
    fontSizePx: 18,
    lineHeight: 1.85,
    marginPx: 22,
    writingDirection: 'horizontal-tb',
    s2twMode: 's2twp',
    normalizeQuotes: true,
  },
  {
    id: 'preset-gray',
    name: '柔灰',
    builtIn: true,
    pinnedSlot: 1,
    theme: {
      bg: '#EAECE8',
      ink: '#171916',
      muted: '#5A6058',
      surface: '#DFE3DC',
      accent: '#2F6CA3',
    },
    fontFamily: 'sans',
    fontSizePx: 18,
    lineHeight: 1.85,
    marginPx: 22,
    writingDirection: 'horizontal-tb',
    s2twMode: 's2twp',
    normalizeQuotes: true,
  },
  {
    id: 'preset-night',
    name: '深夜',
    builtIn: true,
    pinnedSlot: 2,
    theme: {
      bg: '#141614',
      ink: '#C9CEC5',
      muted: '#7F877B',
      surface: '#1C201C',
      accent: '#6FA3D2',
    },
    fontFamily: 'sans',
    fontSizePx: 18,
    lineHeight: 1.85,
    marginPx: 22,
    writingDirection: 'horizontal-tb',
    s2twMode: 's2twp',
    normalizeQuotes: true,
  },
  {
    id: 'preset-vertical',
    name: '文庫直排',
    builtIn: true,
    pinnedSlot: 3,
    theme: {
      bg: '#F4EDE0',
      ink: '#231F1B',
      muted: '#766B5D',
      surface: '#EBE1CE',
      accent: '#2F6CA3',
    },
    fontFamily: 'serif',
    fontSizePx: 19,
    lineHeight: 1.9,
    marginPx: 20,
    writingDirection: 'vertical-rl',
    s2twMode: 's2twp',
    normalizeQuotes: true,
  },
];

const ANCHOR_KEY_PREFIX = 'pureread:anchor:';
const PREFS_KEY = 'pureread:prefs';
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

class PureReadDatabase extends Dexie {
  books!: Table<BookSummary, string>;
  chapters!: Table<Chapter, [string, number]>;
  progress!: Table<AnchorRecord, string>;
  bookmarks!: Table<Bookmark, string>;
  presets!: Table<TypographyRecipe, string>;

  constructor(name = 'PureReadDB') {
    super(name);
    this.version(1).stores({
      books: 'id, fingerprint, lastOpenedAt',
      chapters: '[bookId+chapterIndex], bookId',
      progress: 'bookId, updatedAt',
      bookmarks: 'id, bookId, [bookId+chapterIndex], createdAt',
      presets: 'id, pinnedSlot',
    });
  }
}

export class PureReadStore {
  readonly db: PureReadDatabase;
  private seqMap = new Map<string, number>();

  constructor(dbName = 'PureReadDB') {
    this.db = new PureReadDatabase(dbName);
  }

  private anchorStorageKey(bookId: string): string {
    return `${ANCHOR_KEY_PREFIX}${bookId}`;
  }

  async ensureSeedPresets(): Promise<TypographyRecipe[]> {
    const existing = await this.db.presets.toArray();
    if (existing.length === 0) {
      await this.db.presets.bulkPut(DEFAULT_PRESETS);
      return [...DEFAULT_PRESETS];
    }
    return existing;
  }

  getPreferences(): ReaderPreferences {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ReaderPreferences>;
        return {
          activeRecipeId: typeof parsed.activeRecipeId === 'string' ? parsed.activeRecipeId : DEFAULT_PRESETS[0].id,
          readingMode: parsed.readingMode === 'scroll' || parsed.readingMode === 'tap' ? parsed.readingMode : 'tap',
        };
      }
    } catch {
      // ignore storage errors
    }
    return { activeRecipeId: DEFAULT_PRESETS[0].id, readingMode: 'tap' };
  }

  savePreferences(prefs: Partial<ReaderPreferences>): ReaderPreferences {
    const merged = { ...this.getPreferences(), ...prefs };
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(merged));
    } catch {
      // non-fatal
    }
    return merged;
  }

  async listBooks(): Promise<BookSummary[]> {
    return this.db.books.orderBy('lastOpenedAt').reverse().toArray();
  }

  async getBook(bookId: string): Promise<BookSummary | undefined> {
    return this.db.books.get(bookId);
  }

  async findBookByFingerprint(fingerprint: string): Promise<BookSummary | undefined> {
    return this.db.books.where('fingerprint').equals(fingerprint).first();
  }

  async importBook(parsed: ParsedBook, onProgress?: (written: number, total: number) => void): Promise<BookSummary> {
    const id = `book-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const now = Date.now();

    const chapterTitles: string[] = [];
    const chapterCharOffsets: number[] = [];
    let runningOffset = 0;

    const chapterRows: Chapter[] = parsed.chapters.map((ch) => {
      chapterTitles.push(ch.title);
      chapterCharOffsets.push(runningOffset);
      runningOffset += ch.charCount;
      return {
        bookId: id,
        chapterIndex: ch.chapterIndex,
        title: ch.title,
        blocks: ch.blocks,
        charCount: ch.charCount,
      };
    });

    const summary: BookSummary = {
      id,
      fingerprint: parsed.fingerprint,
      title: parsed.title,
      author: parsed.author,
      format: parsed.format,
      chapterCount: chapterRows.length,
      totalChars: parsed.totalChars,
      chapterTitles,
      chapterCharOffsets,
      addedAt: now,
      lastOpenedAt: now,
    };

    // Batch write chapters in chunks of 200 to keep main thread responsive on 20MB novels
    const BATCH_SIZE = 200;
    for (let i = 0; i < chapterRows.length; i += BATCH_SIZE) {
      await this.db.chapters.bulkPut(chapterRows.slice(i, i + BATCH_SIZE));
      onProgress?.(Math.min(i + BATCH_SIZE, chapterRows.length), chapterRows.length);
    }

    await this.db.books.put(summary);
    this.saveAnchorSync({
      bookId: id,
      chapterIndex: 0,
      paragraphIndex: 0,
      rawCharOffset: 0,
    });

    // Silently request persistent storage on first import (protects iOS/Chrome PWA eviction)
    try {
      if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
        void navigator.storage.persist();
      }
    } catch {
      // non-fatal
    }

    return summary;
  }

  async touchBookOpened(bookId: string): Promise<void> {
    await this.db.books.update(bookId, { lastOpenedAt: Date.now() });
  }

  async readChapter(bookId: string, chapterIndex: number): Promise<Chapter | undefined> {
    return this.db.chapters.get([bookId, chapterIndex]);
  }

  async deleteBook(bookId: string): Promise<void> {
    await this.db.transaction('rw', [this.db.books, this.db.chapters, this.db.progress, this.db.bookmarks], async () => {
      await this.db.books.delete(bookId);
      await this.db.chapters.where('bookId').equals(bookId).delete();
      await this.db.progress.delete(bookId);
      await this.db.bookmarks.where('bookId').equals(bookId).delete();
    });
    this.seqMap.delete(bookId);
    try {
      localStorage.removeItem(this.anchorStorageKey(bookId));
    } catch {
      // ignore
    }
  }

  // --- Zero-Rollback Single-Owner Dual-Write & Reconciliation ---

  readLocalAnchor(bookId: string): AnchorRecord | null {
    try {
      const raw = localStorage.getItem(this.anchorStorageKey(bookId));
      if (!raw) return null;
      const obj = JSON.parse(raw) as Partial<AnchorRecord>;
      if (
        obj.bookId === bookId &&
        typeof obj.chapterIndex === 'number' &&
        typeof obj.paragraphIndex === 'number' &&
        typeof obj.rawCharOffset === 'number' &&
        typeof obj.seq === 'number' &&
        typeof obj.updatedAt === 'number'
      ) {
        return obj as AnchorRecord;
      }
    } catch {
      // ignore corrupted localStorage entry
    }
    return null;
  }

  saveAnchorSync(input: AnchorInput): { record: AnchorRecord; storageWarning: string | null } {
    const prevSeq = Math.max(this.seqMap.get(input.bookId) ?? 0, this.readLocalAnchor(input.bookId)?.seq ?? 0);
    const record: AnchorRecord = {
      bookId: input.bookId,
      chapterIndex: Math.max(0, Math.floor(input.chapterIndex)),
      paragraphIndex: Math.max(0, Math.floor(input.paragraphIndex)),
      rawCharOffset: Math.max(0, Math.floor(input.rawCharOffset)),
      seq: prevSeq + 1,
      updatedAt: Date.now(),
    };
    this.seqMap.set(input.bookId, record.seq);

    let storageWarning: string | null = null;
    try {
      localStorage.setItem(this.anchorStorageKey(input.bookId), JSON.stringify(record));
    } catch {
      // QuotaExceededError or disabled localStorage: degrade gracefully to IndexedDB-only
      storageWarning = '本機快速暫存空間不足，已自動切換為資料庫儲存模式。';
    }

    // Async mirror to IndexedDB
    void this.db.progress.put(record).catch(() => {
      // non-fatal; localStorage still holds the authoritative sync copy
    });

    return { record, storageWarning };
  }

  async reconcileAnchor(bookId: string): Promise<AnchorRecord> {
    const lsRecord = this.readLocalAnchor(bookId);
    const dbRecord = (await this.db.progress.get(bookId)) ?? null;

    let winner: AnchorRecord;
    if (lsRecord && dbRecord) {
      const lsWins =
        lsRecord.seq > dbRecord.seq ||
        (lsRecord.seq === dbRecord.seq && lsRecord.updatedAt >= dbRecord.updatedAt);
      winner = lsWins ? lsRecord : dbRecord;

      // Heal lagging store
      if (lsWins && (dbRecord.seq !== lsRecord.seq || dbRecord.updatedAt !== lsRecord.updatedAt)) {
        await this.db.progress.put(lsRecord);
      } else if (!lsWins) {
        try {
          localStorage.setItem(this.anchorStorageKey(bookId), JSON.stringify(dbRecord));
        } catch {
          // ignore
        }
      }
    } else if (lsRecord) {
      winner = lsRecord;
      await this.db.progress.put(lsRecord);
    } else if (dbRecord) {
      winner = dbRecord;
      try {
        localStorage.setItem(this.anchorStorageKey(bookId), JSON.stringify(dbRecord));
      } catch {
        // ignore
      }
    } else {
      winner = {
        bookId,
        chapterIndex: 0,
        paragraphIndex: 0,
        rawCharOffset: 0,
        seq: 0,
        updatedAt: Date.now(),
      };
    }

    this.seqMap.set(bookId, Math.max(this.seqMap.get(bookId) ?? 0, winner.seq));
    return winner;
  }

  async getAllProgressMap(): Promise<Map<string, AnchorRecord>> {
    const books = await this.db.books.toArray();
    const map = new Map<string, AnchorRecord>();
    for (const book of books) {
      map.set(book.id, await this.reconcileAnchor(book.id));
    }
    return map;
  }

  computeProgressPercent(book: BookSummary, anchor?: AnchorRecord): number {
    if (!anchor || book.totalChars <= 0) return 0;
    const chStart = book.chapterCharOffsets[anchor.chapterIndex] ?? 0;
    const pct = ((chStart + anchor.rawCharOffset) / book.totalChars) * 100;
    return Math.max(0, Math.min(100, pct));
  }

  // --- Bookmarks ---

  async listBookmarks(bookId: string): Promise<Bookmark[]> {
    const items = await this.db.bookmarks.where('bookId').equals(bookId).toArray();
    return items.sort((a, b) => b.createdAt - a.createdAt);
  }

  async toggleBookmark(params: {
    bookId: string;
    chapterIndex: number;
    paragraphIndex: number;
    rawCharOffset: number;
    chapterTitle: string;
    excerpt: string;
  }): Promise<{ saved: boolean; bookmark?: Bookmark }> {
    const existing = await this.db.bookmarks
      .where('[bookId+chapterIndex]')
      .equals([params.bookId, params.chapterIndex])
      .filter((b) => b.paragraphIndex === params.paragraphIndex)
      .first();

    if (existing) {
      await this.db.bookmarks.delete(existing.id);
      return { saved: false };
    }

    const bookmark: Bookmark = {
      id: `bm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      bookId: params.bookId,
      chapterIndex: params.chapterIndex,
      paragraphIndex: params.paragraphIndex,
      rawCharOffset: params.rawCharOffset,
      chapterTitle: params.chapterTitle,
      excerpt: params.excerpt.slice(0, 44),
      createdAt: Date.now(),
    };
    await this.db.bookmarks.put(bookmark);
    return { saved: true, bookmark };
  }

  async deleteBookmark(id: string): Promise<void> {
    await this.db.bookmarks.delete(id);
  }

  // --- Typography Recipes & 4-Slot Pinning ---

  async listPresets(): Promise<TypographyRecipe[]> {
    const all = await this.ensureSeedPresets();
    return all.sort((a, b) => {
      const sa = a.pinnedSlot ?? 99;
      const sb = b.pinnedSlot ?? 99;
      return sa - sb;
    });
  }

  async getPinnedPresets(): Promise<TypographyRecipe[]> {
    const all = await this.listPresets();
    const pinned = all.filter((p) => p.pinnedSlot !== null && p.pinnedSlot !== undefined);
    return pinned.slice(0, 4);
  }

  async savePreset(recipe: TypographyRecipe): Promise<TypographyRecipe> {
    const clamped: TypographyRecipe = {
      ...recipe,
      fontSizePx: clampNum(recipe.fontSizePx, RECIPE_BOUNDS.fontSizePx.min, RECIPE_BOUNDS.fontSizePx.max),
      lineHeight: round1(clampNum(recipe.lineHeight, RECIPE_BOUNDS.lineHeight.min, RECIPE_BOUNDS.lineHeight.max)),
      marginPx: clampNum(recipe.marginPx, RECIPE_BOUNDS.marginPx.min, RECIPE_BOUNDS.marginPx.max),
    };
    await this.db.presets.put(clamped);
    return clamped;
  }

  async createCustomPreset(
    name: string,
    base: Omit<TypographyRecipe, 'id' | 'name' | 'builtIn' | 'pinnedSlot'>
  ): Promise<TypographyRecipe> {
    const recipe: TypographyRecipe = {
      ...base,
      id: `preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      name: name.trim().slice(0, 12) || '自訂配方',
      builtIn: false,
      pinnedSlot: null,
    };
    return this.savePreset(recipe);
  }

  async deletePreset(id: string): Promise<void> {
    const item = await this.db.presets.get(id);
    if (!item || item.builtIn) return;
    const freedSlot = item.pinnedSlot;
    await this.db.presets.delete(id);
    // Restore default built-in into freed slot so Layer 1 always stays at 4 chips
    if (freedSlot !== null && freedSlot !== undefined) {
      const fallback = DEFAULT_PRESETS[freedSlot];
      if (fallback) {
        await this.db.presets.update(fallback.id, { pinnedSlot: freedSlot });
      }
    }
  }

  async pinPresetToSlot(recipeId: string, slot: 0 | 1 | 2 | 3): Promise<void> {
    await this.db.transaction('rw', this.db.presets, async () => {
      const currentOccupant = await this.db.presets.where('pinnedSlot').equals(slot).first();
      if (currentOccupant && currentOccupant.id !== recipeId) {
        await this.db.presets.update(currentOccupant.id, { pinnedSlot: null });
      }
      await this.db.presets.update(recipeId, { pinnedSlot: slot });
    });
  }
}

function clampNum(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

function round1(val: number): number {
  return Math.round(val * 100) / 100;
}

function toBase64Url(jsonStr: string): string {
  const bytes = new TextEncoder().encode(jsonStr);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64: string): string {
  const padded = b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

export function encodeRecipeHash(recipe: TypographyRecipe): string {
  const payload = {
    v: 1,
    n: recipe.name.slice(0, 16),
    t: recipe.theme,
    ff: recipe.fontFamily,
    fs: recipe.fontSizePx,
    lh: recipe.lineHeight,
    mg: recipe.marginPx,
    wd: recipe.writingDirection,
    s2: recipe.s2twMode,
    nq: recipe.normalizeQuotes,
  };
  return `#recipe=${toBase64Url(JSON.stringify(payload))}`;
}

export function decodeRecipeHash(hash: string): RecipeDecodeResult {
  const prefix = '#recipe=';
  const rawHash = hash.startsWith(prefix) ? hash.slice(prefix.length) : hash;
  if (!rawHash || rawHash.length > 2048) {
    return { ok: false, message: '無效的排版配方連結。' };
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(fromBase64Url(rawHash)) as Record<string, unknown>;
  } catch {
    return { ok: false, message: '排版配方連結格式損毀，無法匯入。' };
  }

  if (!parsed || typeof parsed !== 'object' || parsed.v !== 1) {
    return { ok: false, message: '不支援的排版配方版本。' };
  }

  const clampedFields: string[] = [];
  const themeRaw = (parsed.t ?? {}) as Record<string, unknown>;
  const validColor = (val: unknown, fallback: string, key: string): string => {
    if (typeof val === 'string' && HEX_COLOR_RE.test(val)) return val;
    clampedFields.push(key);
    return fallback;
  };

  const defTheme = DEFAULT_PRESETS[0].theme;
  const theme = {
    bg: validColor(themeRaw.bg, defTheme.bg, 'theme.bg'),
    ink: validColor(themeRaw.ink, defTheme.ink, 'theme.ink'),
    muted: validColor(themeRaw.muted, defTheme.muted, 'theme.muted'),
    surface: validColor(themeRaw.surface, defTheme.surface, 'theme.surface'),
    accent: validColor(themeRaw.accent, defTheme.accent, 'theme.accent'),
  };

  const ffRaw = parsed.ff;
  const fontFamily: FontFamilyKey =
    ffRaw === 'sans' || ffRaw === 'serif' || ffRaw === 'kai' ? ffRaw : (clampedFields.push('fontFamily'), 'serif');

  const clampTracked = (raw: unknown, bounds: { min: number; max: number; default: number }, key: string) => {
    const n = typeof raw === 'number' && Number.isFinite(raw) ? raw : bounds.default;
    const clamped = clampNum(n, bounds.min, bounds.max);
    if (clamped !== raw) clampedFields.push(key);
    return round1(clamped);
  };

  const fontSizePx = Math.round(clampTracked(parsed.fs, RECIPE_BOUNDS.fontSizePx, 'fontSizePx'));
  const lineHeight = clampTracked(parsed.lh, RECIPE_BOUNDS.lineHeight, 'lineHeight');
  const marginPx = Math.round(clampTracked(parsed.mg, RECIPE_BOUNDS.marginPx, 'marginPx'));

  const wdRaw = parsed.wd;
  const writingDirection: WritingDirection =
    wdRaw === 'horizontal-tb' || wdRaw === 'vertical-rl'
      ? wdRaw
      : (clampedFields.push('writingDirection'), 'horizontal-tb');

  const s2Raw = parsed.s2;
  const s2twMode: S2twMode =
    s2Raw === 'off' || s2Raw === 's2tw' || s2Raw === 's2twp'
      ? s2Raw
      : (clampedFields.push('s2twMode'), 's2twp');

  const normalizeQuotes = typeof parsed.nq === 'boolean' ? parsed.nq : true;
  const name = typeof parsed.n === 'string' && parsed.n.trim() ? parsed.n.trim().slice(0, 16) : '分享配方';

  return {
    ok: true,
    recipe: {
      name,
      theme,
      fontFamily,
      fontSizePx,
      lineHeight,
      marginPx,
      writingDirection,
      s2twMode,
      normalizeQuotes,
    },
    clampedFields,
  };
}

export const store = new PureReadStore();
