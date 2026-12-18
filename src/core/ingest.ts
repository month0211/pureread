import { unzipSync } from 'fflate';
import type {
  ChapterBlock,
  EncodingPreview,
  IngestResult,
  ParsedChapter,
  TextEncoding,
} from './types';

const SAMPLE_BYTES = 128 * 1024;
const FALLBACK_CHUNK_CHARS = 6000;

// High-frequency Chinese characters (Shared + Simplified + Traditional) for GB18030 vs Big5 scoring
const COMMON_CJK_SET = new Set(
  (
    '的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题党程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处队南给色光门即保治北造百规热领七海口东导器压志世金增争济阶油思术极交受联什认六共权收证改清己美再采转更单风切打白教速花带安场身车例真务具万每目至达走积示议声报斗完类八离华名确才科张信马节话米整空元况今集温传土许步群广石记需段研界拉林律叫且究观越织装影算低持音众书布复容儿须际商非验连断深难近矿千周委素技备半办青省列习响约支般史感劳便团往酸历市克何除消构府称太准精值号率族维划选标写存候毛亲快效斯院查江型眼王按格养易置派层片始却专状育厂京识适属圆包火住调满县局照参红细引听该铁价严' +
    '這為個國時來們於對會發經著進等電裡實兩體機關新線內數還無結問總長運幾區戰則給熱領導壓爭濟認權證改單風車務萬達積議聲報鬥離華確張節話傳許廣記研界織裝算眾書復兒須際驗連斷礦千週備辦省習響勞團歷稱準號維劃選寫親效查養置層專廠識適圓調縣參紅細聽鐵價嚴' +
    '說讀寫聽見聽說話語詞夢笑哭走跑站坐躺看望盯轉身抬頭點頭搖頭冷笑微笑輕聲低聲突然忽然瞬間立刻馬上已經剛剛依然仍然雖然但是可是不過因為所以如果只要'
  ).split('')
);

const CJK_PUNCT_SET = new Set('，。！？「」『』“”：；、…—（）《》〈〉【】'.split(''));

const CHAPTER_HEADING_RE =
  /^\s*(?:第\s*[零一二三四五六七八九十百千萬两兩0-9０-９]+\s*[章回節节卷部集篇幕]|(?:楔子|序章|序言|前言|引言|尾聲|尾声|番外|後記|后记|終章|终章|正文)(?=$|[\s:：·—\-、.．])|Chapter\s+\d+)(?:[\s:：·—\-、.．].*)?$/i;

const SCRAPER_NOISE_RE =
  /^\s*(?:.*(?:最新章節|最新章节|手機用戶請瀏覽|手机用户请浏览|筆趣閣|笔趣阁|起點中文網|起点中文网|請記住本站域名|请记住本站域名|求月票|求推薦票|求推荐票|本章未完|點擊下一頁|点击下一页).*|(?:https?:\/\/|www\.)[a-z0-9.-]+\.[a-z]{2,}\S*)\s*$/i;

export function computeBookFingerprint(fileName: string, buffer: Uint8Array): string {
  let hash = 0x811c9dc5;
  const mix = (slice: Uint8Array) => {
    for (let i = 0; i < slice.length; i++) {
      hash ^= slice[i];
      hash = Math.imul(hash, 0x01000193);
    }
  };
  const head = buffer.subarray(0, Math.min(4096, buffer.length));
  mix(head);
  if (buffer.length > 4096) {
    const tail = buffer.subarray(Math.max(4096, buffer.length - 4096));
    mix(tail);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, '0');
  return `${fileName}|${buffer.length}|${hex}`;
}

export function scoreDecodedChineseText(text: string): number {
  if (!text.length) return -1;
  let common = 0;
  let punct = 0;
  let asciiPrint = 0;
  let replacement = 0;
  let weirdControl = 0;
  let totalNonWs = 0;

  const limit = Math.min(text.length, 32000);
  for (let i = 0; i < limit; i++) {
    const ch = text[i];
    const code = text.charCodeAt(i);
    if (code === 0xfffd) {
      replacement++;
      totalNonWs++;
      continue;
    }
    if (code === 9 || code === 10 || code === 13 || code === 32 || code === 0x3000) {
      continue;
    }
    totalNonWs++;
    if (code < 32 || (code >= 0x7f && code <= 0x9f)) {
      weirdControl++;
    } else if (COMMON_CJK_SET.has(ch)) {
      common++;
    } else if (CJK_PUNCT_SET.has(ch)) {
      punct++;
    } else if (code >= 33 && code <= 126) {
      asciiPrint++;
    }
  }
  if (totalNonWs === 0) return -1;
  const goodRatio = (common * 2.2 + punct * 1.8 + asciiPrint * 0.6) / totalNonWs;
  const badRatio = (replacement * 6 + weirdControl * 5) / totalNonWs;
  return goodRatio - badRatio;
}

export function detectEncoding(bytes: Uint8Array): {
  encoding: TextEncoding;
  confident: boolean;
  previews: EncodingPreview[];
} {
  const sample = bytes.subarray(0, Math.min(bytes.length, SAMPLE_BYTES));

  // UTF-8 BOM
  if (sample.length >= 3 && sample[0] === 0xef && sample[1] === 0xbb && sample[2] === 0xbf) {
    const decoded = new TextDecoder('utf-8').decode(sample.subarray(3));
    return {
      encoding: 'utf-8',
      confident: true,
      previews: [{ encoding: 'utf-8', sample: decoded.slice(0, 300), score: 2 }],
    };
  }

  // Strict UTF-8 validation first
  try {
    const utf8Text = new TextDecoder('utf-8', { fatal: true }).decode(sample);
    const score = scoreDecodedChineseText(utf8Text);
    return {
      encoding: 'utf-8',
      confident: true,
      previews: [{ encoding: 'utf-8', sample: utf8Text.slice(0, 300), score }],
    };
  } catch {
    // Not valid UTF-8 — compare GB18030 vs Big5 via high-frequency CJK & punctuation scoring
  }

  const candidates: TextEncoding[] = ['gb18030', 'big5', 'utf-8'];
  const previews: EncodingPreview[] = candidates.map((enc) => {
    try {
      const text = new TextDecoder(enc, { fatal: false }).decode(sample);
      return {
        encoding: enc,
        sample: text.slice(0, 300),
        score: scoreDecodedChineseText(text),
      };
    } catch {
      return { encoding: enc, sample: '', score: -99 };
    }
  });

  previews.sort((a, b) => b.score - a.score);
  const top = previews[0];
  const runnerUp = previews[1];
  const margin = top.score - runnerUp.score;
  const confident = top.score > 0.35 && margin >= 0.08;

  return {
    encoding: top.encoding,
    confident,
    previews,
  };
}

function cleanLine(raw: string): string {
  return raw.replace(/\r/g, '').replace(/^[\s\u3000]+|[\s\u3000]+$/g, '');
}

function buildBlocksFromLines(lines: string[], heading?: string): { blocks: ChapterBlock[]; charCount: number } {
  const blocks: ChapterBlock[] = [];
  let charCount = 0;

  if (heading) {
    blocks.push({ type: 'h', text: heading });
    charCount += heading.length;
  }

  for (const raw of lines) {
    const line = cleanLine(raw);
    if (!line) continue;
    if (line.length <= 70 && SCRAPER_NOISE_RE.test(line)) continue;
    blocks.push({ type: 'p', text: line });
    charCount += line.length;
  }
  return { blocks, charCount };
}

function splitUnchapteredLines(lines: string[]): ParsedChapter[] {
  const chapters: ParsedChapter[] = [];
  let currentLines: string[] = [];
  let currentChars = 0;

  const flush = () => {
    const title = `第 ${chapters.length + 1} 節`;
    const { blocks, charCount } = buildBlocksFromLines(currentLines, title);
    if (blocks.length > 1) {
      chapters.push({ chapterIndex: chapters.length, title, blocks, charCount });
    }
    currentLines = [];
    currentChars = 0;
  };

  for (const raw of lines) {
    const line = cleanLine(raw);
    if (!line) continue;
    if (line.length <= 70 && SCRAPER_NOISE_RE.test(line)) continue;
    currentLines.push(line);
    currentChars += line.length;
    if (currentChars >= FALLBACK_CHUNK_CHARS) {
      flush();
    }
  }
  if (currentLines.length > 0) flush();
  return chapters;
}

export function splitTxtChapters(text: string): ParsedChapter[] {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');

  const headings: Array<{ lineIdx: number; title: string }> = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = cleanLine(lines[i]);
    if (trimmed.length >= 2 && trimmed.length <= 60 && CHAPTER_HEADING_RE.test(trimmed)) {
      headings.push({ lineIdx: i, title: trimmed });
    }
  }

  if (headings.length === 0) {
    return splitUnchapteredLines(lines);
  }

  const chapters: ParsedChapter[] = [];

  // Optional prologue text before the first chapter heading
  if (headings[0].lineIdx > 0) {
    const preLines = lines.slice(0, headings[0].lineIdx);
    const { blocks, charCount } = buildBlocksFromLines(preLines, '序幕');
    if (blocks.length > 1 && charCount > 30) {
      chapters.push({ chapterIndex: 0, title: '序幕', blocks, charCount });
    }
  }

  for (let h = 0; h < headings.length; h++) {
    const start = headings[h].lineIdx + 1;
    const end = h + 1 < headings.length ? headings[h + 1].lineIdx : lines.length;
    const title = headings[h].title;
    const bodyLines = lines.slice(start, end);
    const { blocks, charCount } = buildBlocksFromLines(bodyLines, title);
    if (blocks.length > 0) {
      chapters.push({
        chapterIndex: chapters.length,
        title,
        blocks,
        charCount,
      });
    }
  }

  return chapters;
}

// --- Pure-JS XML/HTML Sanitizer & Plain-Text Block Extractor (Worker-safe, zero DOMParser dependency) ---

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&mdash;/gi, '—')
    .replace(/&hellip;/gi, '…')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&amp;/gi, '&');
}

/**
 * Strips all dangerous tags (<script>, <style>, <svg>, <iframe>, <head>, comments, event handlers,
 * remote URLs/images) and emits strictly plain-text structured blocks for safe JSX rendering.
 */
export function extractPlainBlocksFromHtml(html: string): {
  inferredTitle: string;
  blocks: ChapterBlock[];
  charCount: number;
} {
  // Capture <title> before stripping <head>
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const docTitle = titleMatch ? cleanLine(decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, ''))) : '';

  // Remove non-content & executable subtrees completely
  let cleaned = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|svg|iframe|object|embed|noscript|head|template)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|svg|iframe|object|embed|link|meta|img|audio|video)\b[^>]*\/?>/gi, '');

  const bodyMatch = cleaned.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  if (bodyMatch) cleaned = bodyMatch[1];

  // Replace <br> with newline tokens and extract block-level elements in document order
  cleaned = cleaned.replace(/<br\s*\/?>/gi, '\n');

  const blocks: ChapterBlock[] = [];
  let charCount = 0;
  let inferredTitle = '';

  const blockRe = /<(h[1-6]|p|blockquote|li|div)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;
  let matchedAny = false;

  while ((match = blockRe.exec(cleaned)) !== null) {
    const tag = match[1].toLowerCase();
    const inner = match[2];
    // Skip wrapper <div> elements that contain nested block elements so we don't duplicate text
    if (tag === 'div' && /<(h[1-6]|p|blockquote|li|div)\b/i.test(inner)) {
      continue;
    }
    matchedAny = true;
    const stripped = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ''));
    const subLines = stripped.split('\n').map(cleanLine).filter(Boolean);
    for (const text of subLines) {
      const type: ChapterBlock['type'] = tag.startsWith('h')
        ? 'h'
        : tag === 'blockquote'
          ? 'quote'
          : 'p';
      if (type === 'h' && !inferredTitle) inferredTitle = text;
      blocks.push({ type, text });
      charCount += text.length;
    }
  }

  // Fallback if XHTML had bare text outside standard block tags
  if (!matchedAny) {
    const plain = decodeHtmlEntities(cleaned.replace(/<[^>]+>/g, '\n'));
    for (const raw of plain.split('\n')) {
      const text = cleanLine(raw);
      if (!text) continue;
      blocks.push({ type: 'p', text });
      charCount += text.length;
    }
  }

  return { inferredTitle: inferredTitle || docTitle, blocks, charCount };
}

function resolveZipPath(baseFile: string, relative: string): string {
  const cleanRel = relative.split('#')[0].split('?')[0];
  const baseParts = baseFile.split('/').slice(0, -1);
  const relParts = cleanRel.split('/');
  const stack = cleanRel.startsWith('/') ? [] : [...baseParts];
  for (const part of relParts) {
    if (!part || part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return decodeURIComponent(stack.join('/'));
}

function parseXmlAttributes(tagText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tagText)) !== null) {
    attrs[m[1]] = decodeHtmlEntities(m[2] ?? m[3] ?? '');
  }
  return attrs;
}

function parseNavTocTitles(navHtml: string, navPath: string): Map<string, string> {
  const map = new Map<string, string>();
  const tocSection =
    navHtml.match(/<nav\b[^>]*epub:type\s*=\s*["'][^"']*toc[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i)?.[1] ??
    navHtml;
  const linkRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = linkRe.exec(tocSection)) !== null) {
    const attrs = parseXmlAttributes(m[1]);
    const href = attrs.href;
    const label = cleanLine(decodeHtmlEntities(m[2].replace(/<[^>]+>/g, '')));
    if (href && label) {
      const resolved = resolveZipPath(navPath, href);
      if (!map.has(resolved)) map.set(resolved, label);
    }
  }
  return map;
}

function parseNcxTocTitles(ncxXml: string, ncxPath: string): Map<string, string> {
  const map = new Map<string, string>();
  const pointRe = /<navPoint\b[^>]*>([\s\S]*?)<\/navPoint>/gi;
  let m: RegExpExecArray | null;
  while ((m = pointRe.exec(ncxXml)) !== null) {
    const chunk = m[1];
    const labelMatch = chunk.match(/<text[^>]*>([\s\S]*?)<\/text>/i);
    const contentMatch = chunk.match(/<content\b([^>]*)\/?>/i);
    if (labelMatch && contentMatch) {
      const label = cleanLine(decodeHtmlEntities(labelMatch[1].replace(/<[^>]+>/g, '')));
      const attrs = parseXmlAttributes(contentMatch[1]);
      if (attrs.src && label) {
        const resolved = resolveZipPath(ncxPath, attrs.src);
        if (!map.has(resolved)) map.set(resolved, label);
      }
    }
  }
  return map;
}

function hasSpineDrmEncryption(encryptionXml: string): boolean {
  // Font obfuscation (Adobe / IDPF) is normal; any other encrypted content is DRM
  const encryptedDataBlocks = encryptionXml.match(/<[^>]*EncryptedData\b[\s\S]*?<\/[^>]*EncryptedData>/gi) ?? [];
  for (const block of encryptedDataBlocks) {
    const isFontObfuscation =
      /http:\/\/www\.idpf\.org\/2008\/embedding/i.test(block) ||
      /http:\/\/ns\.adobe\.com\/pdf\/enc#RC/i.test(block);
    const isFontFile = /\.(ttf|otf|woff2?)["']/i.test(block);
    if (!isFontObfuscation && !isFontFile) {
      return true;
    }
  }
  return false;
}

export function parseEpubBytes(fileName: string, bytes: Uint8Array): IngestResult {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    return {
      ok: false,
      code: 'CORRUPT_ARCHIVE',
      message: 'EPUB 檔案損毀或無法解壓縮。',
    };
  }

  const readText = (path: string): string | null => {
    const entry = files[path] ?? files[Object.keys(files).find((k) => k.toLowerCase() === path.toLowerCase()) ?? ''];
    if (!entry) return null;
    return new TextDecoder('utf-8', { fatal: false }).decode(entry);
  };

  // DRM detection via META-INF/encryption.xml
  const encryptionXml = readText('META-INF/encryption.xml');
  if (encryptionXml && hasSpineDrmEncryption(encryptionXml)) {
    return {
      ok: false,
      code: 'DRM_PROTECTED',
      message: '此 EPUB 受 DRM 加密保護，無法匯入。',
    };
  }

  // Locate OPF via META-INF/container.xml
  const containerXml = readText('META-INF/container.xml');
  if (!containerXml) {
    return {
      ok: false,
      code: 'CORRUPT_ARCHIVE',
      message: '缺少 META-INF/container.xml，非標準 EPUB 格式。',
    };
  }

  const rootfileMatch = containerXml.match(/<rootfile\b([^>]*)\/?>/i);
  const opfPath = rootfileMatch ? parseXmlAttributes(rootfileMatch[1])['full-path'] : '';
  const opfXml = opfPath ? readText(opfPath) : null;
  if (!opfPath || !opfXml) {
    return {
      ok: false,
      code: 'CORRUPT_ARCHIVE',
      message: '無法讀取 EPUB 的 OPF 目錄清單。',
    };
  }

  const titleFromOpf = opfXml.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i)?.[1];
  const authorFromOpf = opfXml.match(/<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i)?.[1];
  const bookTitle =
    (titleFromOpf ? cleanLine(decodeHtmlEntities(titleFromOpf.replace(/<[^>]+>/g, ''))) : '') ||
    fileName.replace(/\.epub$/i, '');
  const author = authorFromOpf ? cleanLine(decodeHtmlEntities(authorFromOpf.replace(/<[^>]+>/g, ''))) : undefined;

  // Parse <manifest> items
  const manifest = new Map<string, { href: string; mediaType: string; properties: string }>();
  let navHref: string | null = null;
  let ncxHref: string | null = null;

  const itemRe = /<item\b([^>]*)\/?>/gi;
  let im: RegExpExecArray | null;
  while ((im = itemRe.exec(opfXml)) !== null) {
    const attrs = parseXmlAttributes(im[1]);
    if (!attrs.id || !attrs.href) continue;
    const mediaType = attrs['media-type'] ?? '';
    const properties = attrs.properties ?? '';
    manifest.set(attrs.id, { href: attrs.href, mediaType, properties });
    if (/\bnav\b/.test(properties)) navHref = attrs.href;
    if (mediaType === 'application/x-dtbncx+xml') ncxHref = attrs.href;
  }

  // Parse TOC (EPUB 3 nav.xhtml first, then EPUB 2 toc.ncx)
  let tocTitles = new Map<string, string>();
  if (navHref) {
    const navPath = resolveZipPath(opfPath, navHref);
    const navXml = readText(navPath);
    if (navXml) tocTitles = parseNavTocTitles(navXml, navPath);
  }
  if (tocTitles.size === 0 && ncxHref) {
    const ncxPath = resolveZipPath(opfPath, ncxHref);
    const ncxXml = readText(ncxPath);
    if (ncxXml) tocTitles = parseNcxTocTitles(ncxXml, ncxPath);
  }

  // Parse <spine> order
  const spineMatch = opfXml.match(/<spine\b[^>]*>([\s\S]*?)<\/spine>/i);
  const spineBody = spineMatch ? spineMatch[1] : opfXml;
  const spineItemRefs: string[] = [];
  const itemrefRe = /<itemref\b([^>]*)\/?>/gi;
  let rm: RegExpExecArray | null;
  while ((rm = itemrefRe.exec(spineBody)) !== null) {
    const attrs = parseXmlAttributes(rm[1]);
    if (attrs.idref && attrs.linear !== 'no') {
      spineItemRefs.push(attrs.idref);
    }
  }

  const chapters: ParsedChapter[] = [];
  let totalChars = 0;

  for (const idref of spineItemRefs) {
    const item = manifest.get(idref);
    if (!item) continue;
    // Skip nav document itself if listed in spine with no narrative text
    const resolved = resolveZipPath(opfPath, item.href);
    const xhtml = readText(resolved);
    if (!xhtml) continue;

    const { inferredTitle, blocks, charCount } = extractPlainBlocksFromHtml(xhtml);
    if (blocks.length === 0 || charCount === 0) continue;

    const tocTitle = tocTitles.get(resolved);
    const title = tocTitle || inferredTitle || `第 ${chapters.length + 1} 章`;

    // Ensure chapter starts with heading block if not already present
    const normalizedBlocks: ChapterBlock[] =
      blocks[0]?.type === 'h' ? blocks : [{ type: 'h', text: title }, ...blocks];
    const finalChars = blocks[0]?.type === 'h' ? charCount : charCount + title.length;

    chapters.push({
      chapterIndex: chapters.length,
      title,
      blocks: normalizedBlocks,
      charCount: finalChars,
    });
    totalChars += finalChars;
  }

  if (chapters.length === 0 || totalChars === 0) {
    return {
      ok: false,
      code: 'EMPTY_BOOK',
      message: '此 EPUB 沒有可讀取的純文字內容。',
    };
  }

  return {
    ok: true,
    book: {
      fingerprint: computeBookFingerprint(fileName, bytes),
      title: bookTitle,
      author,
      format: 'epub',
      encoding: 'utf-8',
      chapters,
      totalChars,
    },
  };
}

export function parseTxtBytes(
  fileName: string,
  bytes: Uint8Array,
  encodingOverride?: TextEncoding
): IngestResult {
  if (bytes.length === 0) {
    return {
      ok: false,
      code: 'EMPTY_BOOK',
      message: '檔案內容為空，無法匯入。',
    };
  }

  let encoding: TextEncoding;
  if (encodingOverride) {
    encoding = encodingOverride;
  } else {
    const detection = detectEncoding(bytes);
    if (!detection.confident) {
      return {
        ok: false,
        code: 'LOW_ENCODING_CONFIDENCE',
        message: '無法自動確認文字編碼，請從下方預覽選擇正確編碼。',
        previews: detection.previews,
      };
    }
    encoding = detection.encoding;
  }

  const text = new TextDecoder(encoding, { fatal: false }).decode(bytes);
  const chapters = splitTxtChapters(text);
  const totalChars = chapters.reduce((acc, ch) => acc + ch.charCount, 0);

  if (chapters.length === 0 || totalChars === 0) {
    return {
      ok: false,
      code: 'EMPTY_BOOK',
      message: '無法從此檔案解析出有效文字內容。',
    };
  }

  return {
    ok: true,
    book: {
      fingerprint: computeBookFingerprint(fileName, bytes),
      title: fileName.replace(/\.txt$/i, ''),
      format: 'txt',
      encoding,
      chapters,
      totalChars,
    },
  };
}

export function parseBookBytes(
  fileName: string,
  bytes: Uint8Array,
  opts?: { encodingOverride?: TextEncoding }
): IngestResult {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.epub')) {
    return parseEpubBytes(fileName, bytes);
  }
  if (lower.endsWith('.txt')) {
    return parseTxtBytes(fileName, bytes, opts?.encodingOverride);
  }
  return {
    ok: false,
    code: 'UNSUPPORTED_FORMAT',
    message: '目前僅支援 .txt 與 .epub 格式。',
  };
}
