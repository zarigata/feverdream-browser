// Content preload injected into every web tab (top frame only for features
// that need the full page). Runs sandboxed with contextIsolation. Exposes
// nothing to the page: all communication goes over narrow IPC channels.
//
// Responsibilities:
//  1. Document-start cosmetics (Shields): synchronous IPC to main so CSS and
//     scriptlets are applied before the page's own scripts run (YouTube-safe).
//  2. Password autofill + capture (vault): suggestions from main, fill in the
//     page, report submits.
//  3. Media detection/control for the Media Hub and mini player.
//  4. Keyboard/mouse shortcuts forwarded to main where needed.
import { ipcRenderer, webFrame } from 'electron';
import { IPC } from '../shared/ipc';

const IS_TOP = (() => {
  try {
    return window.top === window.self;
  } catch {
    return false;
  }
})();

const isWebPage = /^https?:/i.test(location.href);

interface CosmeticsPayload {
  css: string;
  scriptlets: string[];
  hostname: string;
}

interface AutofillSuggestion {
  username: string;
  password: string;
}

interface AutofillPayload {
  suggestions: AutofillSuggestion[];
  hasVault: boolean;
}

function injectStyleElement(css: string): void {
  if (!css) return;
  const apply = () => {
    try {
      if (document.getElementById('fd-shields-style')) return;
      const style = document.createElement('style');
      style.id = 'fd-shields-style';
      style.textContent = css;
      (document.head || document.documentElement)?.appendChild(style);
    } catch {
      /* ignore */
    }
  };
  if (document.documentElement) apply();
  else document.addEventListener('readystatechange', apply, { once: true });
  document.addEventListener('DOMContentLoaded', apply, { once: true });
}

function injectScriptlet(code: string): void {
  const wrapped = `(function(){'use strict';try{${code}\n}catch(e){}})();`;
  try {
    const wf = webFrame as unknown as { executeJavaScript?: (code: string, userGesture?: boolean) => Promise<unknown> };
    if (wf && typeof wf.executeJavaScript === 'function') {
      void wf.executeJavaScript(wrapped, false).catch(() => undefined);
      return;
    }
  } catch {
    /* fall through */
  }
  try {
    const s = document.createElement('script');
    s.textContent = wrapped;
    (document.documentElement || document.head)?.appendChild(s);
    s.remove();
  } catch {
    /* ignore */
  }
}

function runScriptlets(scriptlets: string[]): void {
  if (!scriptlets || scriptlets.length === 0) return;
  for (const code of scriptlets) injectScriptlet(code);
}

/* ------------------------------------------------------------------ */
/* Shields (network counter + document-start cosmetics)               */
/* ------------------------------------------------------------------ */

if (IS_TOP && isWebPage) {
  try {
    const payload = ipcRenderer.sendSync(IPC.contentCosmeticsSync, {
      url: location.href,
      hostname: location.hostname,
    }) as CosmeticsPayload | undefined;
    if (payload) {
      injectStyleElement(payload.css);
      if (payload.scriptlets?.length) {
        // Run immediately if documentElement exists; otherwise as soon as the
        // parser gives us a node (still before most page scripts run).
        if (document.documentElement) runScriptlets(payload.scriptlets);
        else {
          document.addEventListener('readystatechange', () => runScriptlets(payload.scriptlets), { once: true });
        }
      }
    }

    // Dynamic cosmetic rules via MutationObserver.
    try {
      const hostname = location.hostname;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const mo = new MutationObserver(() => {
        if (timer) return;
        timer = setTimeout(() => {
          timer = null;
          try {
            const update = ipcRenderer.sendSync(IPC.contentCosmeticsSync, { url: location.href, hostname, dynamic: true }) as CosmeticsPayload | undefined;
            if (update?.css) injectStyleElement(update.css);
          } catch {
            /* ignore */
          }
        }, 250);
      });
      const start = () => {
        try {
          mo.observe(document.documentElement || document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'id'] });
        } catch {
          /* ignore */
        }
      };
      if (document.documentElement) start();
      else document.addEventListener('readystatechange', start, { once: true });
    } catch {
      /* ignore */
    }
  } catch (err) {
    console.debug('[fd] cosmetics init failed', (err as Error).message);
  }
}

/* ------------------------------------------------------------------ */
/* Password autofill + capture                                        */
/* ------------------------------------------------------------------ */

interface FieldInfo {
  el: HTMLInputElement;
  kind: 'password' | 'username';
}

function visible(el: HTMLInputElement): boolean {
  const rect = el.getBoundingClientRect();
  return rect.width > 20 && rect.height > 10 && getComputedStyle(el).visibility !== 'hidden';
}

function classifyInput(el: HTMLInputElement): 'password' | 'username' | null {
  const type = (el.getAttribute('type') || 'text').toLowerCase();
  const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
  const name = `${el.name || ''} ${el.id || ''} ${el.placeholder || ''}`.toLowerCase();
  if (type === 'password') return 'password';
  if (type === 'email' || ac === 'username' || ac === 'email' || /user|email|login|account/.test(name)) {
    if (type === 'text' || type === 'email' || type === 'tel') return 'username';
  }
  return null;
}

function findLoginFields(): { username: HTMLInputElement | null; password: HTMLInputElement | null } {
  const pwds = [...document.querySelectorAll<HTMLInputElement>('input[type="password"]')].filter((el) => !el.disabled && !el.readOnly && visible(el));
  if (pwds.length === 0) return { username: null, password: null };
  const password = pwds[0];
  // Username field: nearest preceding text/email input in the same form or parent.
  let scope: ParentNode = password.form ?? document;
  let candidates = [...scope.querySelectorAll<HTMLInputElement>('input')].filter((el) => {
    if (el === password || el.type === 'password' || el.disabled || el.readOnly || !visible(el)) return false;
    return classifyInput(el) === 'username';
  });
  if (candidates.length === 0) {
    candidates = [...document.querySelectorAll<HTMLInputElement>('input')].filter((el) => {
      if (el === password || el.type === 'password' || el.disabled || el.readOnly || !visible(el)) return false;
      return classifyInput(el) === 'username';
    });
  }
  // Prefer one that appears before the password field in DOM order.
  let username: HTMLInputElement | null = null;
  for (const c of candidates) {
    if (c.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING) username = c;
  }
  if (!username) username = candidates[0] ?? null;
  return { username, password };
}

let fillingFields = false;

function fillField(el: HTMLInputElement, value: string): void {
  fillingFields = true;
  try {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  } catch {
    el.value = value;
  } finally {
    fillingFields = false;
  }
}

function showAutofillMenu(anchor: HTMLInputElement, suggestions: AutofillSuggestion[]): void {
  document.getElementById('fd-autofill-menu')?.remove();
  if (suggestions.length === 0) return;
  const host = document.createElement('div');
  host.id = 'fd-autofill-menu';
  const rect = anchor.getBoundingClientRect();
  host.style.cssText = `position:fixed;left:${rect.left}px;top:${rect.bottom + 4}px;z-index:2147483647;font-family:system-ui,sans-serif;`;
  const root = host.attachShadow({ mode: 'closed' });
  const box = document.createElement('div');
  box.style.cssText = 'background:#1d1f27;color:#f4f5f8;border:1px solid #3a3f52;border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,.45);min-width:240px;padding:6px;font-size:13px;';
  for (const s of suggestions.slice(0, 5)) {
    const item = document.createElement('button');
    item.type = 'button';
    item.style.cssText = 'display:flex;flex-direction:column;align-items:flex-start;gap:2px;width:100%;text-align:left;background:transparent;border:0;border-radius:7px;padding:7px 9px;color:inherit;cursor:pointer;font-size:13px;';
    item.innerHTML = `<span style="font-weight:600">${escapeHtml(s.username || 'Saved login')}</span><span style="opacity:.65;font-size:11px">FeverDream Vault</span>`;
    item.addEventListener('mouseenter', () => (item.style.background = '#2c3040'));
    item.addEventListener('mouseleave', () => (item.style.background = 'transparent'));
    item.addEventListener('click', () => {
      const fields = findLoginFields();
      const targetUser = fields.username ?? (anchor.type !== 'password' ? anchor : null);
      if (targetUser && s.username) fillField(targetUser, s.username);
      if (fields.password) fillField(fields.password, s.password);
      else if (anchor.type === 'password') fillField(anchor, s.password);
      host.remove();
    });
    box.appendChild(item);
  }
  const close = () => host.remove();
  root.appendChild(box);
  document.documentElement.appendChild(host);
  setTimeout(() => {
    const onDown = (ev: MouseEvent) => {
      if (!host.contains(ev.target as Node)) {
        close();
        document.removeEventListener('mousedown', onDown, true);
      }
    };
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('blur', close, { once: true });
  }, 0);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

const AUTOFILL_ENABLED = IS_TOP && isWebPage;

if (AUTOFILL_ENABLED) {
  let autofill: AutofillPayload | null = null;
  const refreshAutofill = () => {
    try {
      autofill = ipcRenderer.sendSync(IPC.contentAutofillSync, { url: location.href }) as AutofillPayload | undefined ?? null;
    } catch {
      autofill = null;
    }
  };
  refreshAutofill();

  const bound = new WeakSet<HTMLInputElement>();
  const wireField = (el: HTMLInputElement) => {
    if (bound.has(el)) return;
    const kind = classifyInput(el);
    if (!kind) return;
    bound.add(el);

    // Suggest saved credentials on focus / click when available. Refresh from
    // main first so entries saved or a vault unlocked after the page loaded
    // still offer suggestions without requiring a reload.
    const maybeSuggest = () => {
      refreshAutofill();
      if (!autofill?.suggestions?.length) return;
      if (kind === 'password' && autofill.suggestions.length === 0) return;
      showAutofillMenu(el, autofill.suggestions);
    };
    el.addEventListener('focus', maybeSuggest);
    el.addEventListener('click', () => {
      if (document.getElementById('fd-autofill-menu')) return;
      maybeSuggest();
    });

    // Refresh suggestions when the user types a matching username.
    el.addEventListener('input', () => {
      if (fillingFields) return;
      if (kind !== 'username' || !autofill?.suggestions?.length) return;
      const v = el.value.toLowerCase();
      if (v.length < 2) return;
      const filtered = autofill.suggestions.filter((s) => s.username.toLowerCase().includes(v));
      if (filtered.length) showAutofillMenu(el, filtered);
    });
  };

  const scan = () => {
    try {
      for (const el of document.querySelectorAll<HTMLInputElement>('input')) wireField(el);
    } catch {
      /* ignore */
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan, { once: true });
  else scan();
  const scanObserver = new MutationObserver(() => {
    // Light throttling: only rescan if there are password fields now.
    if (document.querySelector('input[type="password"]')) scan();
  });
  const startObserver = () => {
    try {
      scanObserver.observe(document.documentElement, { childList: true, subtree: true });
      setTimeout(() => scanObserver.disconnect(), 15000);
    } catch {
      /* ignore */
    }
  };
  if (document.documentElement) startObserver();
  else document.addEventListener('DOMContentLoaded', startObserver, { once: true });

  // Capture submitted credentials for the vault save prompt.
  let lastSent = '';
  const report = (action: 'save' | 'update') => {
    try {
      const { username, password } = findLoginFields();
      if (!password || !password.value || password.value.length < 3) return;
      const user = username?.value ?? '';
      const key = `${location.origin}|${user}|${password.value}`;
      if (key === lastSent) return;
      lastSent = key;
      ipcRenderer.send(IPC.contentPasswordCaptured, {
        origin: location.origin,
        username: user,
        password: password.value,
        title: document.title || location.hostname,
        action,
      });
    } catch {
      /* ignore */
    }
  };

  document.addEventListener(
    'submit',
    (ev) => {
      const form = ev.target as HTMLFormElement | null;
      if (form && form.querySelector('input[type="password"]')) {
        setTimeout(() => report('save'), 50);
      }
    },
    true,
  );
  // Some SPAs (Google, etc.) navigate without a submit event.
  window.addEventListener('beforeunload', () => {
    const { password } = findLoginFields();
    if (password && password.value) report('save');
  });
  // Also catch Enter key in password fields.
  document.addEventListener(
    'keydown',
    (ev) => {
      if (ev.key === 'Enter') {
        const target = ev.target as HTMLInputElement | null;
        if (target && target.type === 'password' && target.value) setTimeout(() => report('save'), 100);
      }
    },
    true,
  );
}

/* ------------------------------------------------------------------ */
/* Media detection + control (Media Hub + mini player)                */
/* ------------------------------------------------------------------ */

interface MediaState {
  title: string;
  artist: string | null;
  album: string | null;
  artwork: string | null;
  playing: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  url: string;
  site: string;
  isVideo: boolean;
  hasNext: boolean;
  hasPrev: boolean;
}

function pickMediaElement(): HTMLMediaElement | null {
  try {
    const media = [...document.querySelectorAll<HTMLMediaElement>('video,audio')];
    if (media.length === 0) return null;
    const playing = media.filter((m) => !m.paused && !m.ended);
    if (playing.length) {
      return playing.sort((a, b) => b.getBoundingClientRect().width * b.getBoundingClientRect().height - a.getBoundingClientRect().width * a.getBoundingClientRect().height)[0];
    }
    return media.sort((a, b) => b.getBoundingClientRect().width * b.getBoundingClientRect().height - a.getBoundingClientRect().width * a.getBoundingClientRect().height)[0];
  } catch {
    return null;
  }
}

function readMediaState(): MediaState | null {
  const el = pickMediaElement();
  if (!el) return null;
  const meta = (() => {
    try {
      return navigator.mediaSession?.metadata ?? null;
    } catch {
      return null;
    }
  })();
  const isVideo = el instanceof HTMLVideoElement;
  const site = location.hostname;
  const hasNext = !!document.querySelector('.ytp-next-button, [data-testid="next-button"], button[aria-label*="next" i]');
  const hasPrev = !!document.querySelector('.ytp-prev-button, [data-testid="previous-button"], button[aria-label*="previous" i]');
  return {
    title: meta?.title || document.title || site,
    artist: meta?.artist || null,
    album: meta?.album || null,
    artwork: meta?.artwork?.[meta.artwork.length - 1]?.src || null,
    playing: !el.paused && !el.ended,
    currentTime: Number.isFinite(el.currentTime) ? el.currentTime : 0,
    duration: Number.isFinite(el.duration) ? el.duration : 0,
    volume: el.volume,
    muted: el.muted,
    url: location.href,
    site,
    isVideo,
    hasNext,
    hasPrev,
  };
}

if (IS_TOP && isWebPage) {
  let lastKey = '';
  const sendState = () => {
    try {
      const state = readMediaState();
      if (!state) {
        ipcRenderer.send(IPC.contentReportMedia, null);
        return;
      }
      const key = `${state.title}|${state.playing}|${Math.floor(state.currentTime)}|${state.duration}|${state.volume}|${state.muted}|${state.artwork}|${state.artist}|${state.url}`;
      if (key === lastKey) return;
      lastKey = key;
      ipcRenderer.send(IPC.contentReportMedia, state);
    } catch {
      /* ignore */
    }
  };
  setInterval(sendState, 700);
  document.addEventListener('play', sendState, true);
  document.addEventListener('pause', sendState, true);
  document.addEventListener('ended', sendState, true);
  document.addEventListener('loadedmetadata', sendState, true);
  window.addEventListener('DOMContentLoaded', sendState, { once: true });

  ipcRenderer.on(IPC.contentMediaCommand, (_e, cmd: { command: string; value?: number }) => {
    try {
      const el = pickMediaElement();
      if (!el) return;
      switch (cmd.command) {
        case 'play':
          void el.play().catch(() => undefined);
          break;
        case 'pause':
          el.pause();
          break;
        case 'toggle':
          if (el.paused) void el.play().catch(() => undefined);
          else el.pause();
          break;
        case 'seek':
          if (typeof cmd.value === 'number') el.currentTime = Math.max(0, Math.min(el.duration || Infinity, cmd.value));
          break;
        case 'volume':
          if (typeof cmd.value === 'number') el.volume = Math.max(0, Math.min(1, cmd.value));
          break;
        case 'mute':
          el.muted = !el.muted;
          break;
        case 'next':
          (document.querySelector<HTMLElement>('.ytp-next-button, [data-testid="next-button"], button[aria-label*="next" i]'))?.click();
          break;
        case 'prev':
          (document.querySelector<HTMLElement>('.ytp-prev-button, [data-testid="previous-button"], button[aria-label*="previous" i]'))?.click();
          break;
      }
      sendState();
    } catch {
      /* ignore */
    }
  });

  // React to page visibility changes for accurate play state.
  document.addEventListener('visibilitychange', sendState);
}
