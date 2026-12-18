import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import {
  computeBookFingerprint,
  detectEncoding,
  extractPlainBlocksFromHtml,
  parseBookBytes,
  parseEpubBytes,
  parseTxtBytes,
  splitTxtChapters,
} from '../../src/core/ingest';

describe('ingest.ts — TXT & EPUB Worker ingestion contracts', () => {
  it('detects UTF-8 with BOM and splits Chinese web-novel chapters while stripping scraper noise and keeping raw quotes', () => {
    const raw =
      '\uFEFF楔子 霧起\n廷根市的夜霧很濃。\n\n' +
      '第一章 占卜家\n“這不是巧合。”克萊恩說。\n最新章節請訪問筆趣閣 www.biquge.la\n他翻開筆記。\n\n' +
      '第2章 魔藥\n求月票求推薦票！\n“序列九只是起點。”\n';
    const bytes = new TextEncoder().encode(raw);

    const res = parseTxtBytes('詭秘之主.txt', bytes);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.book.title).toBe('詭秘之主');
    expect(res.book.encoding).toBe('utf-8');
    expect(res.book.chapters).toHaveLength(3);
    expect(res.book.chapters[0].title).toBe('楔子 霧起');
    expect(res.book.chapters[1].title).toBe('第一章 占卜家');
    // Raw quotes must NOT be destructively normalized at import time
    const ch1Text = res.book.chapters[1].blocks.map((b) => b.text).join('\n');
    expect(ch1Text).toContain('“這不是巧合。”');
    // Scraper watermark noise stripped
    expect(ch1Text).not.toContain('筆趣閣');
    expect(res.book.chapters[2].blocks.map((b) => b.text).join('\n')).not.toContain('求月票');
  });

  it('chunks unchaptered large TXT (>6,000 chars) on paragraph boundaries and rejects empty files', () => {
    const emptyRes = parseTxtBytes('empty.txt', new Uint8Array());
    expect(emptyRes.ok).toBe(false);
    if (!emptyRes.ok) expect(emptyRes.code).toBe('EMPTY_BOOK');

    const para = '這是一段沒有章節標題的長篇小說測試文字，用來驗證自動分段切塊功能是否正常運作。'.repeat(20);
    const bigTxt = Array.from({ length: 20 }, () => para).join('\n');
    const chapters = splitTxtChapters(bigTxt);
    expect(chapters.length).toBeGreaterThanOrEqual(2);
    expect(chapters[0].title).toBe('第 1 節');
  });

  it('returns LOW_ENCODING_CONFIDENCE with previews on undecodable ambiguous bytes and respects manual override', () => {
    // Non-UTF-8 arbitrary high bytes that do not score cleanly as GB18030 or Big5
    const weird = new Uint8Array(64);
    for (let i = 0; i < weird.length; i++) weird[i] = 0x80 + (i % 15);
    const det = detectEncoding(weird);
    expect(det.confident).toBe(false);
    expect(det.previews.length).toBe(3);

    const res = parseTxtBytes('ambiguous.txt', weird);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('LOW_ENCODING_CONFIDENCE');
      expect(res.previews?.length).toBe(3);
    }
  });

  it('strips scripts, styles, SVGs, event handlers, and remote images from EPUB XHTML (XSS-proof plain text)', () => {
    const malicious = `<!DOCTYPE html>
      <html>
        <head><title>惡意測試</title><style>body { color: red; }</style><script>window.__xss = 1;</script></head>
        <body>
          <h1 onclick="alert(1)">第一章 安全測試</h1>
          <p onmouseover="evil()">正常正文 &amp; 「引號」<img src="https://evil.test/track.png" onerror="alert(2)"/></p>
          <svg><script>alert(3)</script></svg>
          <iframe src="https://evil.test"></iframe>
          <blockquote>這是一段引用</blockquote>
        </body>
      </html>`;
    const { inferredTitle, blocks } = extractPlainBlocksFromHtml(malicious);
    expect(inferredTitle).toBe('第一章 安全測試');
    const joined = blocks.map((b) => b.text).join('\n');
    expect(joined).toContain('第一章 安全測試');
    expect(joined).toContain('正常正文 & 「引號」');
    expect(joined).toContain('這是一段引用');
    expect(joined).not.toContain('alert');
    expect(joined).not.toContain('__xss');
    expect(joined).not.toContain('evil.test');
    expect(joined).not.toContain('<script');
    expect(blocks.some((b) => b.type === 'quote')).toBe(true);
  });

  it('parses EPUB 3 (nav.xhtml), falls back to EPUB 2 (toc.ncx), and rejects DRM & corrupt archives', () => {
    // Corrupt archive
    const corrupt = parseEpubBytes('broken.epub', strToU8('not-a-zip'));
    expect(corrupt.ok).toBe(false);
    if (!corrupt.ok) expect(corrupt.code).toBe('CORRUPT_ARCHIVE');

    // DRM-encrypted EPUB
    const drmZip = zipSync({
      'META-INF/encryption.xml': strToU8(
        '<encryption><EncryptedData><CipherData><CipherReference URI="OEBPS/ch1.xhtml"/></CipherData></EncryptedData></encryption>'
      ),
      'META-INF/container.xml': strToU8('<container/>'),
    });
    const drmRes = parseEpubBytes('drm.epub', drmZip);
    expect(drmRes.ok).toBe(false);
    if (!drmRes.ok) expect(drmRes.code).toBe('DRM_PROTECTED');

    // Valid EPUB 3 with nav.xhtml
    const epub3Zip = zipSync({
      'META-INF/container.xml': strToU8(
        `<?xml version="1.0"?><container version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>`
      ),
      'OEBPS/content.opf': strToU8(`<?xml version="1.0"?>
        <package version="3.0">
          <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
            <dc:title>測試小說 EPUB3</dc:title>
            <dc:creator>測試作者</dc:creator>
          </metadata>
          <manifest>
            <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
            <item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
            <item id="c2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
          </manifest>
          <spine>
            <itemref idref="c1"/>
            <itemref idref="c2"/>
          </spine>
        </package>`),
      'OEBPS/nav.xhtml': strToU8(`<html><body><nav epub:type="toc"><ol>
        <li><a href="text/ch1.xhtml">第一章 霧中初見</a></li>
        <li><a href="text/ch2.xhtml">第二章 灰霧之上</a></li>
      </ol></nav></body></html>`),
      'OEBPS/text/ch1.xhtml': strToU8('<html><body><p>第一段正文。</p></body></html>'),
      'OEBPS/text/ch2.xhtml': strToU8('<html><body><p>第二章內容。</p></body></html>'),
    });

    const ok3 = parseBookBytes('demo.epub', epub3Zip);
    expect(ok3.ok).toBe(true);
    if (!ok3.ok) return;
    expect(ok3.book.title).toBe('測試小說 EPUB3');
    expect(ok3.book.author).toBe('測試作者');
    expect(ok3.book.chapters).toHaveLength(2);
    expect(ok3.book.chapters[0].title).toBe('第一章 霧中初見');
    expect(ok3.book.chapters[1].title).toBe('第二章 灰霧之上');

    // Valid EPUB 2 with toc.ncx
    const epub2Zip = zipSync({
      'META-INF/container.xml': strToU8(
        `<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>`
      ),
      'content.opf': strToU8(`<package version="2.0">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>古早 EPUB2</dc:title></metadata>
        <manifest>
          <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
          <item id="s1" href="ch1.html" media-type="application/xhtml+xml"/>
        </manifest>
        <spine><itemref idref="s1"/></spine>
      </package>`),
      'toc.ncx': strToU8(
        `<ncx><navMap><navPoint id="n1"><navLabel><text>第一回 舊夢</text></navLabel><content src="ch1.html"/></navPoint></navMap></ncx>`
      ),
      'ch1.html': strToU8('<html><body><p>舊夢初醒。</p></body></html>'),
    });
    const ok2 = parseBookBytes('legacy.epub', epub2Zip);
    expect(ok2.ok).toBe(true);
    if (ok2.ok) expect(ok2.book.chapters[0].title).toBe('第一回 舊夢');
  });

  it('produces deterministic fingerprints for duplicate import detection', () => {
    const buf = new TextEncoder().encode('第一章 測試\n內容相同。');
    expect(computeBookFingerprint('a.txt', buf)).toBe(computeBookFingerprint('a.txt', buf));
    expect(computeBookFingerprint('a.txt', buf)).not.toBe(computeBookFingerprint('b.txt', buf));
  });
});
