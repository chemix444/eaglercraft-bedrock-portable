'use strict';

(() => {
  try {
    try {
      const h = (window.location && window.location.hostname ? window.location.hostname : '').toLowerCase();
      if (h === 'eaglercraft.com' || h.endsWith('.eaglercraft.com')) {
        window.sessionStorage.setItem('eagler_save_prompt_shown', '1');
      }
    } catch {
      // Ignore storage restrictions in opaque/sandboxed frames
    }

    const markGuard = () => {
      if (document.documentElement) {
        document.documentElement.dataset.eaglerInputGuard = '1';
      }
    };
    if (document.documentElement) {
      markGuard();
    } else {
      window.addEventListener('DOMContentLoaded', markGuard, { once: true });
    }

    const isEditableTarget = (target) => {
      const el = target && target.nodeType === 1 ? target : document.activeElement;
      if (!el || el.nodeType !== 1) return false;
      const tag = el.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      return Boolean(el.isContentEditable);
    };

    const blockedCtrlKeys = new Set([
      'r', 'w', 't', 'n', 'p', 's', 'f', 'g', 'h', 'j', 'u', 'l',
      'd', 'o', 'k', 'q', '+', '-', '=', '_', '0', 'tab', 'pageup', 'pagedown'
    ]);

    const scrollKeys = new Set([' ', 'Spacebar', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

    // Bubble phase: game <canvas> and listeners receive events FIRST with defaultPrevented === false,
    // and then browser default actions (reload, back, close, zoom, find, print, etc.) are cancelled.
    window.addEventListener(
      'keydown',
      (e) => {
        const key = typeof e.key === 'string' ? e.key : '';
        const lowerKey = key.toLowerCase();
        const isFnKey = /^F([1-9]|1[0-2])$/.test(key);
        const isNavKey =
          key === 'BrowserBack' ||
          key === 'BrowserForward' ||
          key === 'BrowserRefresh' ||
          key === 'BrowserStop' ||
          key === 'BrowserHome' ||
          key === 'BrowserSearch' ||
          (e.altKey && (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'Home'));

        if (isFnKey || isNavKey) {
          e.preventDefault();
          return;
        }

        if (isEditableTarget(e.target)) {
          return;
        }

        if (key === 'Backspace') {
          e.preventDefault();
          return;
        }

        if ((e.ctrlKey || e.metaKey) && blockedCtrlKeys.has(lowerKey)) {
          e.preventDefault();
          return;
        }

        const inCanvasOrLocked =
          Boolean(document.pointerLockElement) ||
          (e.target && e.target.tagName === 'CANVAS');

        if (inCanvasOrLocked && (key === 'Tab' || scrollKeys.has(key))) {
          e.preventDefault();
        }
      },
      false
    );

    window.addEventListener(
      'wheel',
      (e) => {
        if (e.ctrlKey) {
          e.preventDefault();
        }
      },
      { passive: false }
    );

    const suppressSideMouse = (e) => {
      if (e.button === 3 || e.button === 4) {
        e.preventDefault();
      }
    };
    window.addEventListener('mousedown', suppressSideMouse, false);
    window.addEventListener('auxclick', suppressSideMouse, false);

    const lockKeyboard = () => {
      if (navigator.keyboard && typeof navigator.keyboard.lock === 'function') {
        navigator.keyboard.lock().catch(() => {});
      }
    };

    document.addEventListener('fullscreenchange', () => {
      if (document.fullscreenElement) lockKeyboard();
    });
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement) lockKeyboard();
    });

    // Fatal Minecraft / WASM / WebGL crash detection
    const fatalErrorPattern =
      /WebAssembly\.RuntimeError|out of memory|cannot enlarge memory|memory access out of bounds|unreachable executed|wasm.*abort|RangeError.*WebAssembly\.Memory/i;

    window.addEventListener('error', (event) => {
      const msg = (event && event.message) || (event && event.error && event.error.message) || '';
      if (fatalErrorPattern.test(String(msg))) {
        console.error('__EAGLER_GAME_CRASH__:wasm:' + String(msg).slice(0, 200));
      }
    });

    window.addEventListener('unhandledrejection', (event) => {
      const reason = event && event.reason;
      const msg =
        (reason && typeof reason === 'object' && reason.message) ||
        (reason !== undefined ? String(reason) : '');
      if (fatalErrorPattern.test(String(msg))) {
        console.error('__EAGLER_GAME_CRASH__:wasm:' + String(msg).slice(0, 200));
      }
    });

    let webglLostTimer = null;
    window.addEventListener(
      'webglcontextlost',
      () => {
        if (webglLostTimer !== null) clearTimeout(webglLostTimer);
        webglLostTimer = setTimeout(() => {
          console.error('__EAGLER_GAME_CRASH__:webgl');
        }, 2500);
      },
      true
    );
    window.addEventListener(
      'webglcontextrestored',
      () => {
        if (webglLostTimer !== null) {
          clearTimeout(webglLostTimer);
          webglLostTimer = null;
        }
      },
      true
    );
  } catch {
    // Non-fatal guard setup failure
  }
})();
