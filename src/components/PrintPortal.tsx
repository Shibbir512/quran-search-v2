import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';

interface PrintPortalProps {
  /** When true, marks document.body with `has-print-portal` so @media print hides the entire #root app shell. */
  active: boolean;
  /** Optional ref attached to the off-screen 210mm print container for waitForPrintAssets(). */
  containerRef?: React.RefObject<HTMLDivElement>;
  children: React.ReactNode;
}

/**
 * Mounts printable A5 Landscape exam sheets as a direct child of document.body
 * via React Portal — completely isolated from #root, flex/h-screen/overflow-hidden
 * wrappers, space-y-* margins, modals, headers, sidebars, and the © IhsanIT footer.
 *
 * Falls back to inline rendering during SSR (e.g. renderToStaticMarkup tests).
 */
export const PrintPortal: React.FC<PrintPortalProps> = ({
  active,
  containerRef,
  children,
}) => {
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (active) {
      document.body.classList.add('has-print-portal');
      return () => {
        document.body.classList.remove('has-print-portal');
      };
    }
    return undefined;
  }, [active]);

  const content = (
    <div
      ref={containerRef}
      className={active ? 'tanjim-print-portal print-only-batch' : 'print-only-batch'}
      aria-hidden={!active}
    >
      {children}
    </div>
  );

  if (typeof document === 'undefined') {
    return content;
  }

  return createPortal(content, document.body);
};
