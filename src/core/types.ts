export type BookFormat = 'txt' | 'epub';
export type TextEncoding = 'utf-8' | 'gb18030' | 'big5';
export type ReadingMode = 'scroll' | 'tap';
export type WritingDirection = 'horizontal-tb' | 'vertical-rl';
export type S2twMode = 'off' | 's2tw' | 's2twp';
export type FontFamilyKey = 'sans' | 'serif' | 'kai';

export interface ChapterBlock {
  type: 'h' | 'p' | 'quote';
  text: string;
}

export interface Chapter {
  bookId: string;
  chapterIndex: number;
  title: string;
  blocks: ChapterBlock[];
  charCount: number;
}

export interface ParsedChapter {
  chapterIndex: number;
  title: string;
  blocks: ChapterBlock[];
  charCount: number;
}

export interface ParsedBook {
  fingerprint: string;
  title: string;
  author?: string;
  format: BookFormat;
  encoding: TextEncoding;
  chapters: ParsedChapter[];
  totalChars: number;
}

export type IngestErrorCode =
  | 'DRM_PROTECTED'
  | 'CORRUPT_ARCHIVE'
  | 'EMPTY_BOOK'
  | 'UNSUPPORTED_FORMAT'
  | 'LOW_ENCODING_CONFIDENCE';

export interface EncodingPreview {
  encoding: TextEncoding;
  sample: string;
  score: number;
}

export type IngestResult =
  | { ok: true; book: ParsedBook }
  | {
      ok: false;
      code: IngestErrorCode;
      message: string;
      previews?: EncodingPreview[];
    };

export interface BookSummary {
  id: string;
  fingerprint: string;
  title: string;
  author?: string;
  format: BookFormat;
  chapterCount: number;
  totalChars: number;
  chapterTitles: string[];
  chapterCharOffsets: number[];
  addedAt: number;
  lastOpenedAt: number;
}

export interface AnchorInput {
  bookId: string;
  chapterIndex: number;
  paragraphIndex: number;
  rawCharOffset: number;
}

export interface AnchorRecord extends AnchorInput {
  seq: number;
  updatedAt: number;
}

export interface Bookmark {
  id: string;
  bookId: string;
  chapterIndex: number;
  paragraphIndex: number;
  rawCharOffset: number;
  chapterTitle: string;
  excerpt: string;
  createdAt: number;
}

export interface RecipeTheme {
  bg: string;
  ink: string;
  muted: string;
  surface: string;
  accent: string;
}

export interface TypographyRecipe {
  id: string;
  name: string;
  builtIn?: boolean;
  pinnedSlot?: 0 | 1 | 2 | 3 | null;
  theme: RecipeTheme;
  fontFamily: FontFamilyKey;
  fontSizePx: number;
  lineHeight: number;
  marginPx: number;
  writingDirection: WritingDirection;
  s2twMode: S2twMode;
  normalizeQuotes: boolean;
}

export interface TransformOpts {
  s2twMode: S2twMode;
  normalizeQuotes: boolean;
}

export interface TransformedChapter {
  bookId: string;
  chapterIndex: number;
  title: string;
  blocks: ChapterBlock[];
  rawBlocks: ChapterBlock[];
}

export interface ReaderPreferences {
  activeRecipeId: string;
  readingMode: ReadingMode;
}

export interface RecipeValidationResult {
  ok: true;
  recipe: Omit<TypographyRecipe, 'id' | 'builtIn' | 'pinnedSlot'>;
  clampedFields: string[];
}

export interface RecipeValidationError {
  ok: false;
  message: string;
}

export type RecipeDecodeResult = RecipeValidationResult | RecipeValidationError;
