export const MODAL_PORTAL_TARGET_ID = 'app-content-area';

/** Tailwind `md`: from here up the sidebar is docked; below it the app shows the mobile footer nav. */
const DESKTOP_QUERY = '(min-width: 768px)';

/**
 * Modals center within the content area (right of the sidebar) when rendered
 * inside MainLayout, and fall back to full-viewport centering (e.g. login
 * pages) when that container isn't present.
 *
 * On a phone they always go to <body>: the content area is its own stacking
 * context (`relative z-30`) and the footer nav is a root-level z-50 bar, so a
 * modal inside the content area was painted UNDER the nav and its footer
 * buttons (Cancel / Save) were hidden behind it. From <body> the modal's
 * backdrop covers the nav (see the z-index in Modal / CommandPalette).
 */
export function getModalPortalTarget(): { node: HTMLElement; scoped: boolean } {
  const onPhone = typeof window.matchMedia === 'function' && !window.matchMedia(DESKTOP_QUERY).matches;
  const scopedNode = onPhone ? null : document.getElementById(MODAL_PORTAL_TARGET_ID);
  return scopedNode ? { node: scopedNode, scoped: true } : { node: document.body, scoped: false };
}
