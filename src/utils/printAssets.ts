import { TANJIM_LOGO_DATA_URI } from '../assets/tanjimLogoDataUri';

/**
 * Bundled crisp 420x420 monochrome PNG Data URI for the Tanjim logo.
 * Because it is an inline data: URI (like CornerOrnaments), both the header logo
 * and centered watermark render reliably in dev, test, window.print(), and html2canvas
 * without external image fetches or base-path issues.
 */
export { TANJIM_LOGO_DATA_URI };

/**
 * Waits for web fonts AND every <img> inside `container` to finish loading and decoding
 * before invoking window.print() or html2canvas().
 */
export async function waitForPrintAssets(container: ParentNode | null): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }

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
  }

  await new Promise<void>((resolve) => {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
    } else {
      setTimeout(resolve, 16);
    }
  });
}
