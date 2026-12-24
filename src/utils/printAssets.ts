import { TANJIM_LOGO_DATA_URI } from '../assets/tanjimLogoDataUri';

/**
 * Bundled crisp 420x420 monochrome PNG Data URI for the Tanjim logo.
 * Because it is an inline data: URI (like CornerOrnaments), both the header logo
 * and centered watermark render reliably in dev, test, window.print(), and html2canvas
 * without external image fetches or base-path issues.
 */
export { TANJIM_LOGO_DATA_URI };

/**
 * Waits for web fonts, every <img> inside `container` to finish loading/decoding,
 * AND every `AutoFitArabicLine` element (`[data-autofit-pending="true"]`) to settle
 * before invoking window.print() or html2canvas().
 */
export async function loadRequiredPrintFonts(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  if (typeof document.fonts.load === 'function') {
    await Promise.allSettled([
      document.fonts.load("400 16px 'Amiri'"),
      document.fonts.load("400 16px 'AlQuran IndoPak'"),
      document.fonts.load("400 14px 'Noto Sans Bengali'"),
      document.fonts.load("700 14px 'Noto Sans Bengali'"),
    ]);
  }
  if (document.fonts.ready) {
    await document.fonts.ready;
  }
}

export async function waitForPrintAssets(container: ParentNode | null): Promise<void> {
  await loadRequiredPrintFonts();

  if (container) {
    const imgs = Array.from(container.querySelectorAll('img'));
    await Promise.all(
      imgs.map((img) => {
        if (img.complete && img.naturalWidth > 0) {
          return typeof img.decode === 'function'
            ? img.decode().catch(() => {})
            : Promise.resolve();
        }
        return new Promise<void>((resolve) => {
          img.onload = () => {
            if (typeof img.decode === 'function') {
              img.decode().catch(() => {}).finally(resolve);
            } else {
              resolve();
            }
          };
          img.onerror = () => resolve();
        });
      })
    );

    // Wait for AutoFitArabicLine measurements to settle (replaces fragile fixed 20ms timeout)
    const maxWaitMs = 600;
    const start = Date.now();
    while (Date.now() - start < maxWaitMs) {
      const pending = container.querySelectorAll('[data-autofit-pending="true"]');
      if (pending.length === 0) break;
      await new Promise<void>((resolve) => {
        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          window.requestAnimationFrame(() => resolve());
        } else {
          setTimeout(resolve, 16);
        }
      });
    }
  }

  await new Promise<void>((resolve) => {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
    } else {
      setTimeout(resolve, 16);
    }
  });
}
