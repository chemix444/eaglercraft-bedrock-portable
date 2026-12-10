'use strict';

(() => {
  try {
    const msAuthDomains = [
      'microsoft.com',
      'live.com',
      'microsoftonline.com',
      'xbox.com',
      'xboxlive.com',
      'msauth.net',
      'msftauth.net',
      'msauthimages.net',
      'msftauthimages.net',
      'aka.ms',
      'minecraft.net',
      'minecraftservices.com'
    ];
    const h = (window.location && window.location.hostname ? window.location.hostname : '').toLowerCase();
    if (h && msAuthDomains.some((d) => h === d || h.endsWith('.' + d))) {
      return;
    }

    try {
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
  } catch {
    // Non-fatal guard setup failure
  }
})();
