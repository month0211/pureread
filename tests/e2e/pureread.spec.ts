import { expect, test } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';

function makeLongChineseTxtBuffer(): Buffer {
  const ch1Body = Array.from(
    { length: 28 },
    (_, i) =>
      `第${i + 1}段：“这不是单纯的巧合，内存和方便面都准备好了。”克莱恩将手杖轻靠在书桌边缘，指尖拂过泛黄的羊皮纸，窗外廷根市的薄雾正沿着瓦斯路灯缓缓散开，屋内的怀表发出细微的滴答声。`
  ).join('\n');

  const ch2Body = Array.from(
    { length: 12 },
    (_, i) => `第二章第${i + 1}段：“欢迎来到灰雾之上。”长桌两端静默无声，古老的青铜纹路在微光中若隐若现。`
  ).join('\n');

  const fullText = `第一章 占卜家与魔药配方\n${ch1Body}\n\n第二章 灰雾之上的低语\n${ch2Body}\n`;
  return Buffer.from(fullText, 'utf-8');
}

function makeSampleEpub3Buffer(): Buffer {
  const zipped = zipSync({
    'META-INF/container.xml': strToU8(
      `<?xml version="1.0"?><container version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>`
    ),
    'OEBPS/content.opf': strToU8(`<?xml version="1.0"?>
      <package version="3.0">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:title>灰霧紀事</dc:title>
        </metadata>
        <manifest>
          <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
          <item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
          <item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine>
          <itemref idref="c1"/>
          <itemref idref="c2"/>
        </spine>
      </package>`),
    'OEBPS/nav.xhtml': strToU8(`<html><body><nav epub:type="toc"><ol>
      <li><a href="ch1.xhtml">第一章 霧中初見</a></li>
      <li><a href="ch2.xhtml">第二章 鐘聲迴盪</a></li>
    </ol></nav></body></html>`),
    'OEBPS/ch1.xhtml': strToU8(
      `<html><head><script>window.__pureread_xss = true;</script></head><body><p onclick="window.__pureread_xss=true">“第一章安全段落。”這是一段來自 EPUB3 的測試文字。</p></body></html>`
    ),
    'OEBPS/ch2.xhtml': strToU8(
      `<html><body><p>第二章的鐘聲在午夜敲響，整座城市緩緩沉入薄霧。</p></body></html>`
    ),
  });
  return Buffer.from(zipped);
}

test.describe('PureRead Offline PWA — Critical Browser E2E Suite', () => {
  test('1. TXT import + OpenCC s2twp + zero-rollback across pagehide & full reload', async ({ page }) => {
    await page.goto('/');

    // Import multi-page Simplified Chinese TXT
    await page.getByTestId('file-input').setInputFiles({
      name: '詭秘之主.txt',
      mimeType: 'text/plain',
      buffer: makeLongChineseTxtBuffer(),
    });

    const viewport = page.getByTestId('reader-viewport');
    await expect(viewport).toBeVisible({ timeout: 10_000 });

    // Verify OpenCC s2twp + Taiwan corner quotes rendered live
    await expect(viewport).toContainText('記憶體');
    await expect(viewport).toContainText('泡麵');
    await expect(viewport).toContainText('「這不是單純的巧合');

    // Verify multi-page horizontal tap mode & turn forward 2 pages via right-30% tap
    const initialCount = Number(await viewport.getAttribute('data-page-count'));
    expect(initialCount).toBeGreaterThanOrEqual(3);

    const box = (await viewport.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.88, box.y + box.height * 0.5);
    await expect(viewport).toHaveAttribute('data-page-index', '1');
    await page.mouse.click(box.x + box.width * 0.88, box.y + box.height * 0.5);
    await expect(viewport).toHaveAttribute('data-page-index', '2');

    // Capture anchor before reload and verify sync localStorage persisted
    const savedAnchorBefore = await page.evaluate(() => {
      const key = Object.keys(localStorage).find((k) => k.startsWith('pureread:anchor:'));
      return key ? JSON.parse(localStorage.getItem(key)!) : null;
    });
    expect(savedAnchorBefore).not.toBeNull();
    expect(savedAnchorBefore.paragraphIndex).toBeGreaterThan(0);

    // Simulate mobile background kill (pagehide) + full browser reload
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await page.reload();

    const viewportAfter = page.getByTestId('reader-viewport');
    await expect(viewportAfter).toBeVisible({ timeout: 10_000 });
    await expect(viewportAfter).toContainText('記憶體');

    // Must NOT roll back to page 0!
    const restoredPage = Number(await viewportAfter.getAttribute('data-page-index'));
    expect(restoredPage).toBeGreaterThanOrEqual(1);
  });

  test('2. 4-cell layout switches + vertical-rl dynamic left mask + inverted tap zones', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('file-input').setInputFiles({
      name: '直排測試.txt',
      mimeType: 'text/plain',
      buffer: makeLongChineseTxtBuffer(),
    });

    const viewport = page.getByTestId('reader-viewport');
    await expect(viewport).toBeVisible({ timeout: 10_000 });
    const box = (await viewport.boundingBox())!;

    // Tap center to open floating frosted glass pill, switch to 文庫直排 (vertical-rl)
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect(page.getByTestId('floating-bottom-pill')).toHaveCSS('opacity', '1');
    await page.getByTestId('preset-chip-preset-vertical').click();

    await expect(viewport).toHaveAttribute('data-writing-direction', 'vertical-rl');
    await expect(page.getByTestId('vertical-left-mask')).toBeVisible();
    await expect(page.getByTestId('vertical-right-mask')).toBeVisible();

    // Dynamic left mask must be at least marginPx (20px) so no next-page vertical column bleeds in
    const leftMaskBox = (await page.getByTestId('vertical-left-mask').boundingBox())!;
    expect(leftMaskBox.width).toBeGreaterThanOrEqual(20);

    // Close overlay via center tap, then tap LEFT 30% to advance page in vertical-rl (inverted direction!)
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect(page.getByTestId('floating-bottom-pill')).toHaveCSS('opacity', '0');

    await page.mouse.click(box.x + box.width * 0.12, box.y + box.height * 0.5);
    await expect(viewport).toHaveAttribute('data-page-index', '1');

    // Open overlay -> Settings -> switch to continuous scroll mode
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.getByTestId('open-settings-btn').click();
    await page.getByTestId('mode-scroll').click();
    await page.getByTestId('close-settings-btn').click();
    await expect(viewport).toHaveAttribute('data-reading-mode', 'scroll');
  });

  test('3. Floating frosted glass pill causes 0 canvas reflow + Settings live preview + #recipe= import', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByTestId('file-input').setInputFiles({
      name: '靜墨測試.txt',
      mimeType: 'text/plain',
      buffer: makeLongChineseTxtBuffer(),
    });

    const viewport = page.getByTestId('reader-viewport');
    await expect(viewport).toBeVisible({ timeout: 10_000 });
    const beforeBox = (await viewport.boundingBox())!;

    // Toggle overlay open via center tap — viewport height & position must remain 100% identical (0 reflow)
    await page.mouse.click(beforeBox.x + beforeBox.width * 0.5, beforeBox.y + beforeBox.height * 0.5);
    await expect(page.getByTestId('floating-bottom-pill')).toHaveCSS('opacity', '1');
    const afterBox = (await viewport.boundingBox())!;
    expect(afterBox.height).toBe(beforeBox.height);
    expect(afterBox.y).toBe(beforeBox.y);

    // Open Settings -> test live preview font size, font family & quote toggle -> verify theme switch preserves them
    await page.getByTestId('open-settings-btn').click();
    await expect(page.getByTestId('settings-drawer')).toBeVisible();
    await page.getByTestId('font-inc').click();
    await page.getByTestId('font-inc').click();
    await expect(page.getByTestId('font-size-val')).toHaveText('20px');
    await page.locator('[data-testid="settings-drawer"] button:has-text("楷體")').click();
    await page.getByTestId('quote-off').click();
    await expect(page.getByTestId('settings-live-preview')).toContainText('“');
    await page.getByTestId('quote-on').click();
    await expect(page.getByTestId('settings-live-preview')).toContainText('「');

    // Switch color theme inside Settings AND via floating pill — font size & family must NOT reset!
    await page.getByTestId('theme-swatch-preset-night').click();
    await expect(page.getByTestId('font-size-val')).toHaveText('20px');
    await expect(viewport).toHaveCSS('font-size', '20px');
    await page.getByTestId('close-settings-btn').click();
    await page.getByTestId('preset-chip-preset-gray').click();
    await expect(viewport).toHaveCSS('font-size', '20px');
    await page.getByTestId('open-settings-btn').click();
    await expect(page.getByTestId('font-size-val')).toHaveText('20px');

    await page.getByTestId('share-recipe-btn').click();
    const shareText = (await page.getByTestId('recipe-share-output').textContent()) ?? '';
    expect(shareText).toContain('#recipe=');
    const hash = shareText.slice(shareText.indexOf('#recipe='));

    // Open shared recipe URL and confirm preview modal saves cleanly
    await page.goto(`/${hash}`);
    await expect(page.getByTestId('incoming-recipe-modal')).toBeVisible();
    await page.getByTestId('confirm-import-recipe').click();
    await expect(page.getByTestId('incoming-recipe-modal')).toBeHidden();
  });

  test('4. EPUB 3 (nav.xhtml) XSS-safe import + TOC jump + bookmark + cascading delete', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('file-input').setInputFiles({
      name: '灰霧紀事.epub',
      mimeType: 'application/epub+zip',
      buffer: makeSampleEpub3Buffer(),
    });

    const viewport = page.getByTestId('reader-viewport');
    await expect(viewport).toBeVisible({ timeout: 10_000 });
    await expect(viewport).toContainText('第一章安全段落');

    // Verify XSS script inside EPUB NEVER executed in main PWA DOM
    const xssFired = await page.evaluate(() => (window as unknown as { __pureread_xss?: boolean }).__pureread_xss);
    expect(xssFired).toBeUndefined();

    // Open overlay -> TOC -> jump to Chapter 2 -> toggle 1-tap bookmark
    const box = (await viewport.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.getByTestId('open-toc-btn').click();
    await page.getByTestId('toc-item-1').click();
    await expect(viewport).toContainText('第二章的鐘聲');

    await page.getByTestId('bookmark-toggle-btn').click();
    await page.getByTestId('open-bookmarks-btn').click();
    await expect(page.getByTestId('toc-bookmark-drawer')).toContainText('第二章 鐘聲迴盪');

    // Return to Library and delete book (verifying cascading cleanup of localStorage + IndexedDB)
    await page.locator('[data-testid="toc-bookmark-drawer"] button:has-text("✕")').first().click();
    await page.getByTestId('back-to-library').click();
    await expect(page.getByTestId('hero-book-card')).toContainText('灰霧紀事');

    const menuBtn = page.locator('[data-testid^="book-menu-"]').first();
    await menuBtn.click();
    await page.locator('[data-testid^="delete-book-"]').first().click();

    await expect(page.getByTestId('hero-book-card')).toHaveCount(0);
    const remainingAnchorKeys = await page.evaluate(() =>
      Object.keys(localStorage).filter((k) => k.startsWith('pureread:anchor:'))
    );
    expect(remainingAnchorKeys).toHaveLength(0);
  });

  test('5. Long horizontal chapter keeps exact margins on penultimate & final page (zero drift, zero last-page clamp)', async ({
    page,
  }) => {
    await page.goto('/');

    // Build a 140-paragraph chapter (~25+ pages on 390x844) to catch cumulative drift & last-page clamp
    const longChapterLines = ['第221章 不要臉'];
    for (let i = 1; i <= 140; i++) {
      longChapterLines.push(
        `「朱家不缺生命原液，她的傷勢、容貌應該已經恢復，現在朱家要告你惡意報復，並要求松海分部捉拿止殺宮主。」第${i}段內容繼續推進劇情，確認每一頁的左右邊距完全對齊。`
      );
    }
    await page.getByTestId('file-input').setInputFiles({
      name: '長章節對齊測試.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(longChapterLines.join('\n\n'), 'utf8'),
    });

    const viewport = page.getByTestId('reader-viewport');
    await expect(viewport).toBeVisible({ timeout: 10_000 });
    await expect(viewport).toContainText('朱家不缺生命原液');

    const totalPages = Number(await viewport.getAttribute('data-page-count'));
    expect(totalPages).toBeGreaterThanOrEqual(15);

    const box = (await viewport.boundingBox())!;
    const measureVisibleMargins = async () =>
      page.evaluate(() => {
        const vp = document.querySelector('[data-testid="reader-viewport"]')!;
        const vpRect = vp.getBoundingClientRect();
        const ps = Array.from(vp.querySelectorAll<HTMLElement>('[data-p-idx]'));
        const rects: Array<{ left: number; right: number }> = [];
        for (const p of ps) {
          for (const cr of Array.from(p.getClientRects())) {
            if (cr.width > 20 && cr.right > vpRect.left + 1 && cr.left < vpRect.right - 1) {
              rects.push({ left: cr.left - vpRect.left, right: vpRect.right - cr.right });
            }
          }
        }
        return { vw: vpRect.width, count: rects.length, rects };
      });

    // Check page 1
    const firstStats = await measureVisibleMargins();
    expect(firstStats.count).toBeGreaterThan(0);
    for (const r of firstStats.rects) {
      expect(r.left).toBeGreaterThanOrEqual(20);
      expect(r.left).toBeLessThanOrEqual(24);
      expect(r.right).toBeGreaterThanOrEqual(20);
      expect(r.right).toBeLessThanOrEqual(24);
    }

    // Turn all the way to penultimate page (N-1) and final page (N)
    for (let p = 1; p < totalPages - 1; p++) {
      await page.mouse.click(box.x + box.width * 0.88, box.y + box.height * 0.5);
    }
    await expect(viewport).toHaveAttribute('data-page-index', String(totalPages - 2));
    await page.waitForTimeout(280);

    const penultStats = await measureVisibleMargins();
    expect(penultStats.count).toBeGreaterThan(0);
    for (const r of penultStats.rects) {
      expect(r.left).toBeGreaterThanOrEqual(20);
      expect(r.left).toBeLessThanOrEqual(24);
      expect(r.right).toBeGreaterThanOrEqual(20);
      expect(r.right).toBeLessThanOrEqual(24);
    }

    // Turn to FINAL page (totalPages - 1)
    await page.mouse.click(box.x + box.width * 0.88, box.y + box.height * 0.5);
    await expect(viewport).toHaveAttribute('data-page-index', String(totalPages - 1));
    await page.waitForTimeout(280);

    const lastStats = await measureVisibleMargins();
    expect(lastStats.count).toBeGreaterThan(0);
    for (const r of lastStats.rects) {
      expect(r.left).toBeGreaterThanOrEqual(20);
      expect(r.left).toBeLessThanOrEqual(24);
      expect(r.right).toBeGreaterThanOrEqual(20);
      expect(r.right).toBeLessThanOrEqual(24);
    }
  });

  test('6. Gesture shield blocks text-node hits + left/right swipe turns pages in horizontal & vertical-rl', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByTestId('file-input').setInputFiles({
      name: '滑動翻頁測試.txt',
      mimeType: 'text/plain',
      buffer: makeLongChineseTxtBuffer(),
    });

    const viewport = page.getByTestId('reader-viewport');
    await expect(viewport).toBeVisible({ timeout: 10_000 });
    await expect(viewport).toContainText('記憶體');

    // Verify transparent gesture shield covers the tap viewport with zero text nodes (prevents Android Touch-to-Search)
    const gestureLayer = page.getByTestId('tap-gesture-layer');
    await expect(gestureLayer).toBeVisible();
    await expect(gestureLayer).toHaveCSS('touch-action', 'none');
    const shieldText = await gestureLayer.textContent();
    expect(shieldText).toBe('');

    const box = (await viewport.boundingBox())!;
    const swipe = async (fromRelX: number, toRelX: number) => {
      const y = box.y + box.height * 0.5;
      await page.mouse.move(box.x + box.width * fromRelX, y);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * toRelX, y, { steps: 8 });
      await page.mouse.up();
    };

    // Horizontal swipe LEFT -> Next page (0 -> 1)
    await swipe(0.8, 0.25);
    await expect(viewport).toHaveAttribute('data-page-index', '1');

    // Horizontal swipe RIGHT -> Prev page (1 -> 0)
    await swipe(0.25, 0.8);
    await expect(viewport).toHaveAttribute('data-page-index', '0');

    // Switch to vertical-rl (文庫直排) and test inverted swipe direction (swipe RIGHT -> Next page 0 -> 1)
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.getByTestId('preset-chip-preset-vertical').click();
    await expect(viewport).toHaveAttribute('data-writing-direction', 'vertical-rl');
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect(page.getByTestId('floating-bottom-pill')).toHaveCSS('opacity', '0');

    await swipe(0.25, 0.8);
    await expect(viewport).toHaveAttribute('data-page-index', '1');
    await swipe(0.8, 0.25);
    await expect(viewport).toHaveAttribute('data-page-index', '0');
  });
});


