/**
 * Prevents the default Edge WebView2 / browser context menu globally in capture phase
 * without blocking custom React `onContextMenu` handlers in child components.
 */
export function installGlobalContextMenuBlocker(target: EventTarget = window): () => void {
  const onContextMenu = (event: Event) => {
    event.preventDefault();
  };
  target.addEventListener("contextmenu", onContextMenu, { capture: true });
  return () => {
    target.removeEventListener("contextmenu", onContextMenu, { capture: true });
  };
}
