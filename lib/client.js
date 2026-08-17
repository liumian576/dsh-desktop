/**
 * dsh-desktop — browser half.
 *
 * Runs inside the dsh web GUI: injects a 「桌面应用」 entry into the sidebar
 * that launches the desktop shell through the loopback launch route. Pure DOM
 * work — no React, no shell API — so it can never disturb the shell's
 * reconciliation. Failure policy: mounting problems are logged, never thrown.
 *
 * The sidebar shell exposes no slot an external plugin can register into, so
 * the entry is injected at DOM level (task-board / ssh precedent) with a
 * MutationObserver that re-inserts the row whenever a React re-render
 * displaces it.
 *
 * Export discipline (packages/client rule): the /client surface carries what
 * cordis loading needs plus types only — all value exports stay internal.
 */
window.__ModuleLoader__.load({
  id: '@cheramvb/dsh-desktop',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    /** Route family of the host half (same origin). */
    const API = {
      status: '/api/dsh-desktop/status',
      launch: '/api/dsh-desktop/launch',
    };

    /** Stable data attribute identifying the injected entry row. */
    const ENTRY_SELECTOR = '[data-dsh-desktop-entry]';

    /** Inline icon (matches the shell's 16px nav-icon look): a desktop monitor glyph. */
    const ICON =
      '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.5" width="12" height="8.5" rx="1.5"/><path d="M5.5 13.5h5"/><path d="M8 11v2.5"/></svg>';

    /** Inline icon for the web-version entry: a globe/browser glyph. */
    const WEB_ICON =
      '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M2.5 8h11"/><path d="M8 2a9.5 9.5 0 0 1 0 12M8 2a9.5 9.5 0 0 0 0 12"/></svg>';

    /** Scoped styles for the entry row and the feedback toast. */
    function injectStyles() {
      const style = document.createElement('style');
      style.setAttribute('data-dsh-desktop-styles', '');
      style.textContent = `
[data-dsh-desktop-entry] {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 8px 12px;
  margin: 2px 0;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
  line-height: 1.4;
  text-align: left;
  cursor: pointer;
  -webkit-app-region: no-drag;
}
[data-dsh-desktop-entry]:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
[data-dsh-desktop-entry][data-active='true'] { background: color-mix(in srgb, currentColor 12%, transparent); }
[data-dsh-desktop-entry]:disabled { opacity: 0.6; cursor: default; }
[data-dsh-desktop-entry-icon] {
  display: inline-flex;
  flex: none;
  width: 18px;
  height: 18px;
  align-items: center;
  justify-content: center;
  color: inherit;
}
[data-dsh-desktop-entry-label] { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
[data-dsh-desktop-toast] {
  position: fixed;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 2147483646;
  max-width: min(420px, calc(100vw - 32px));
  padding: 9px 16px;
  border-radius: 10px;
  background: rgba(20, 22, 26, 0.92);
  color: #f2f4f8;
  font-size: 13px;
  line-height: 1.5;
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.28);
  opacity: 0;
  transform: translateX(-50%) translateY(-6px);
  transition: opacity 0.18s ease, transform 0.18s ease;
  pointer-events: none;
}
[data-dsh-desktop-toast][data-visible='true'] { opacity: 1; transform: translateX(-50%) translateY(0); }
[data-dsh-desktop-toast][data-kind='error'] { background: rgba(120, 32, 32, 0.94); }
`;
      document.head.appendChild(style);
    }

    /** One lightweight toast (top-center), no shell API dependency. */
    let toastEl = null;
    let toastTimer = null;
    function toast(message, kind) {
      if (toastEl === null) {
        toastEl = document.createElement('div');
        toastEl.setAttribute('data-dsh-desktop-toast', '');
        document.body.appendChild(toastEl);
      }
      toastEl.textContent = message;
      toastEl.dataset.kind = kind === 'error' ? 'error' : 'info';
      requestAnimationFrame(() => {
        toastEl.dataset.visible = 'true';
      });
      if (toastTimer !== null) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        delete toastEl.dataset.visible;
      }, 2600);
    }

    /** The launch flow: probe support, then POST the launch action. */
    async function onLaunch(button) {
      button.disabled = true;
      const label = button.querySelector('[data-dsh-desktop-entry-label]');
      const previous = label ? label.textContent : '';
      try {
        const status = await fetch(API.status).then((r) => r.json());
        // Runtime missing? The launch route lazy-bootstraps it (first-click
        // download of the Electron binary, ~1-4 min). Do NOT bail on
        // !supported — returning here would make the server-side auto-install
        // unreachable and the click would do nothing.
        if (label) label.textContent = status.supported ? '启动中…' : '正在安装桌面组件…';
        const res = await fetch(API.launch, { method: 'POST' }).then((r) => r.json());
        if (res.ok) {
          toast('桌面应用已启动');
        } else if (!status.supported) {
          toast('安装失败：请检查网络，或设置 ELECTRON_MIRROR 镜像后重试', 'error');
        } else {
          toast(typeof res.error === 'string' ? res.error : '启动失败', 'error');
        }
      } catch {
        toast('启动失败，请稍后重试', 'error');
      } finally {
        button.disabled = false;
        if (label) label.textContent = previous;
      }
    }

    /** Open the web app in the default browser via the shell bridge. */
    function onOpenWeb() {
      try {
        if (window.dshDesktop && typeof window.dshDesktop.openInBrowser === 'function') {
          window.dshDesktop.openInBrowser();
        } else {
          toast('当前环境不支持', 'error');
        }
      } catch {
        toast('打开网页版失败', 'error');
      }
    }

    /**
     * Build an entry row (a detached button; insert once the shell is up).
     * @param kind - 'desktop' (web GUI → opens the desktop app) or 'web'
     *   (inside the desktop shell → opens the web app in the browser).
     */
    function createEntry(kind) {
      const isWeb = kind === 'web';
      const entry = document.createElement('button');
      entry.type = 'button';
      entry.dataset.dshDesktopEntry = '';
      entry.setAttribute('aria-label', isWeb ? '打开网页版' : '桌面应用');
      entry.setAttribute('title', isWeb ? '在浏览器中打开网页版' : '打开桌面应用');
      entry.innerHTML =
        '<span data-dsh-desktop-entry-icon>' +
        (isWeb ? WEB_ICON : ICON) +
        '</span><span data-dsh-desktop-entry-label>' +
        (isWeb ? '打开网页版' : '桌面应用') +
        '</span>';
      entry.addEventListener('click', () => {
        if (isWeb) onOpenWeb();
        else onLaunch(entry);
      });
      return entry;
    }

    /** Find the sidebar shell root element, or undefined while not yet mounted. */
    function sidebarRoot() {
      const column = document.querySelector('[data-pane="sidebar"], [class*="sidebarCol"]');
      if (column === null) return undefined;
      const logoOwner = column.querySelector('[class*="logoRow"]')?.parentElement;
      return logoOwner ?? column.firstElementChild;
    }

    /** The New Session button: nested in the logo row on current shells, a direct child on legacy shells. */
    function newSessionButton(root) {
      const nested = root.querySelector('button[class*="newSession"]');
      if (nested !== null) return nested;
      for (const child of root.children) {
        if (child.tagName === 'BUTTON') return child;
      }
      return undefined;
    }

    /** Re-insert the entry after the New Session row (before the browser region). */
    function placeEntry(root, entry) {
      const button = newSessionButton(root);
      if (button === undefined) return false;
      if (entry.parentElement !== root) {
        const row = button.closest('[class*="logoRow"]');
        const base = row !== null && row.parentElement === root ? row : button;
        const family = Array.from(root.children).filter(
          (el) =>
            el instanceof HTMLElement &&
            el.matches('[data-dsh-taskboard-entry], [data-dsh-ssh-entry], [data-dsh-desktop-entry]'),
        );
        // The desktop entry sits after the whole family block.
        const anchor = family.length > 0 ? family[family.length - 1].nextElementSibling : base.nextElementSibling;
        root.insertBefore(entry, anchor);
      }
      return true;
    }

    let disposer = null;

    /**
     * Mount the sidebar entry, waiting for the shell to render and self-healing
     * on later React re-renders.
     * @param kind - entry variant: 'desktop' (web GUI) or 'web' (inside the shell).
     * @returns disposer removing the entry, observers, styles, and toast.
     */
    function mountSidebarEntry(kind) {
      const entry = createEntry(kind);
      let root;
      let placed = false;

      const tryPlace = () => {
        if (root !== undefined && !root.isConnected) {
          rootObserver.disconnect();
          root = undefined;
          placed = false;
        }
        if (placed) {
          if (document.body.contains(entry)) return;
          rootObserver.disconnect();
          root = undefined;
          placed = false;
        }
        root ??= sidebarRoot();
        if (root === undefined) return;
        placed = placeEntry(root, entry);
        if (placed) rootObserver.observe(root, { childList: true, subtree: true });
      };

      const waitObserver = new MutationObserver(() => {
        tryPlace();
      });
      waitObserver.observe(document.body, { childList: true, subtree: true });

      const rootObserver = new MutationObserver(() => {
        if (root === undefined || !root.isConnected) {
          placed = false;
          tryPlace();
          return;
        }
        if (!root.contains(entry)) {
          placed = placeEntry(root, entry);
        }
      });

      tryPlace();

      return () => {
        waitObserver.disconnect();
        rootObserver.disconnect();
        entry.remove();
        document.querySelectorAll('[data-dsh-desktop-styles], [data-dsh-desktop-toast]').forEach((el) => el.remove());
      };
    }

    /** Required services (kept in line with sibling plugins; the runtime must be up first). */
    const inject = ['slots', 'locale'];

    /**
     * True when this page runs inside the dsh desktop shell (Electron): the
     * shell's preload exposes the `window.dshDesktop` bridge via contextBridge
     * in every window mode (frameless or native frame), so it is the reliable
     * marker — unlike #dsh-desktop-chrome, which only exists in frameless mode.
     */
    function inDesktopShell() {
      return typeof window.dshDesktop !== 'undefined';
    }

    /**
     * Mount the sidebar entry.
     * @param ctx - client root context.
     */
    function apply(ctx) {
      try {
        injectStyles();
        // Closed loop: the web browser shows 「桌面应用」(launches the shell);
        // inside the shell the same slot becomes 「打开网页版」(opens the web
        // app in the default browser via the shell bridge).
        disposer = mountSidebarEntry(inDesktopShell() ? 'web' : 'desktop');
      } catch (error) {
        console.warn('[dsh-desktop] mount failed:', error);
      }
      ctx.effect(
        () => () => {
          if (disposer !== null) {
            disposer();
            disposer = null;
          }
        },
        'dsh-desktop: ui mounts',
      );
    }

    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  },
});
