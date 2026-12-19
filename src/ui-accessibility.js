/**
 * @file Accessibility helpers for YearLens Studio.
 * WAI-ARIA tablist keyboard navigation, disclosure toggles, focus
 * management, keyboard shortcuts, dialog helpers, and aria-live announcements.
 * All helpers are safe to import in non-DOM (Node) environments.
 */

import { sanitizeString } from './security.js';

/** Selector for WAI-ARIA tabs. */
export const TAB_SELECTOR = '[role="tab"]';

/**
 * Resolve a root node or document safely.
 * @param {Document|Element|null} [root] Optional root.
 * @returns {Document|Element|null} Resolved root or null.
 */
function resolveRoot(root) {
  if (root && typeof root.querySelectorAll === 'function') return root;
  if (typeof document !== 'undefined') return document;
  return null;
}

/**
 * Resolve an element by ID or reference.
 * @param {string|Element|null|undefined} target Element or ID.
 * @param {Document|Element|null} [root] Root for ID lookup.
 * @returns {Element|null} Element or null.
 */
function resolveElement(target, root) {
  if (!target) return null;
  if (typeof target === 'string') {
    const scope = resolveRoot(root);
    if (!scope) return null;
    if (typeof scope.getElementById === 'function') return scope.getElementById(target);
    return typeof scope.querySelector === 'function' ? scope.querySelector(`#${target}`) : null;
  }
  return target;
}

/**
 * Readable label for a tab.
 * @param {Element} tab Tab element.
 * @returns {string} Label.
 */
function tabLabel(tab) {
  return sanitizeString(
    tab.getAttribute('aria-label') || tab.textContent || '',
    120
  ).replace(/\s+/g, ' ');
}

/**
 * Get all tabs within a root (defaults to document), in DOM order.
 * @param {Document|Element|null} [root] Root.
 * @returns {HTMLElement[]} Tabs.
 */
export function getTabs(root) {
  const scope = resolveRoot(root);
  if (!scope) return [];
  return Array.from(scope.querySelectorAll(TAB_SELECTOR)).filter((t) => !t.hasAttribute('disabled'));
}

/**
 * Find the panel controlled by a tab.
 * @param {HTMLElement} tab Tab element.
 * @returns {HTMLElement|null} Panel element.
 */
export function getTabPanel(tab) {
  if (!tab || typeof tab.getAttribute !== 'function') return null;
  const id = tab.getAttribute('aria-controls');
  if (!id) return null;
  const doc = tab.ownerDocument || (typeof document !== 'undefined' ? document : null);
  return doc ? doc.getElementById(id) : null;
}

/**
 * Activate a tab: update aria-selected, roving tabindex, and panel visibility.
 * @param {HTMLElement|null} tab Tab to activate.
 * @param {object} [options] Options.
 * @param {boolean} [options.focus=false] Move DOM focus to the tab.
 * @param {boolean} [options.announce=true] Announce selection to screen readers.
 * @returns {HTMLElement|null} Activated tab.
 */
export function activateTab(tab, options = {}) {
  if (!tab) return null;
  const { focus = false, announce: shouldAnnounce = true } = options;
  const doc = tab.ownerDocument || (typeof document !== 'undefined' ? document : null);
  const tabs = getTabs(doc);
  const list = tabs.length ? tabs : [tab];
  if (!list.includes(tab)) return null;

  list.forEach((t, index) => {
    const selected = t === tab;
    t.setAttribute('aria-selected', String(selected));
    t.tabIndex = selected ? 0 : -1;
    const panel = getTabPanel(t);
    if (panel) panel.hidden = !selected;
    if (selected) {
      if (shouldAnnounce) {
        announce(`${tabLabel(t)} tab selected, ${index + 1} of ${list.length}.`);
      }
    }
  });

  if (focus && typeof tab.focus === 'function') tab.focus();
  return tab;
}

/**
 * Handle roving-tabindex keyboard navigation on a tablist.
 * Supports ArrowLeft/ArrowRight/ArrowUp/ArrowDown, Home, and End.
 * @param {KeyboardEvent} event Keydown event.
 * @param {object} [options] Options.
 * @param {boolean} [options.announce=true] Announce activation.
 * @returns {boolean} True if the key was handled.
 */
export function handleTabKeydown(event, options = {}) {
  if (!event || typeof event.key !== 'string') return false;
  const origin = /** @type {HTMLElement} */ (event.target && typeof event.target.closest === 'function'
    ? (event.target.closest(TAB_SELECTOR) || event.target)
    : event.target);
  if (!origin || origin.getAttribute?.('role') !== 'tab') return false;
  const doc = origin.ownerDocument || (typeof document !== 'undefined' ? document : null);
  const tabs = getTabs(doc);
  if (tabs.length === 0) return false;
  const index = tabs.indexOf(origin);
  if (index === -1) return false;

  let nextIndex = -1;
  switch (event.key) {
    case 'ArrowRight':
    case 'ArrowDown':
      nextIndex = (index + 1) % tabs.length;
      break;
    case 'ArrowLeft':
    case 'ArrowUp':
      nextIndex = (index - 1 + tabs.length) % tabs.length;
      break;
    case 'Home':
      nextIndex = 0;
      break;
    case 'End':
      nextIndex = tabs.length - 1;
      break;
    default:
      return false;
  }
  if (typeof event.preventDefault === 'function') event.preventDefault();
  activateTab(tabs[nextIndex], { focus: true, announce: options.announce !== false });
  return true;
}

/**
 * Initialize WAI-ARIA tablist behavior (click + keyboard) within a root.
 * @param {Document|Element|null} [root] Root containing the tablist.
 * @returns {() => void} Cleanup function.
 */
export function initTabs(root) {
  const scope = resolveRoot(root);
  if (!scope) return () => {};
  const tablist = scope.querySelector('[role="tablist"]');
  if (!tablist) return () => {};

  const onKeydown = (event) => handleTabKeydown(event);
  const onClick = (event) => {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    const tab = target.closest(TAB_SELECTOR);
    if (tab && tablist.contains(tab)) activateTab(tab, { focus: true });
  };

  tablist.addEventListener('keydown', onKeydown);
  tablist.addEventListener('click', onClick);

  // Normalize initial selection (respects markup aria-selected="true").
  const tabs = getTabs(scope);
  const initial = tabs.find((t) => t.getAttribute('aria-selected') === 'true') || tabs[0];
  if (initial) activateTab(initial, { focus: false, announce: false });

  return () => {
    tablist.removeEventListener('keydown', onKeydown);
    tablist.removeEventListener('click', onClick);
  };
}

/**
 * Set a disclosure button/panel pair's expanded state.
 * @param {string|Element|null} buttonOrId Toggle button (or ID).
 * @param {string|Element|null} panelOrId Controlled panel (or ID).
 * @param {boolean} expanded Desired state.
 * @returns {boolean} New expanded state.
 */
export function setDisclosureState(buttonOrId, panelOrId, expanded) {
  const button = resolveElement(buttonOrId);
  const panel = resolveElement(panelOrId, button?.ownerDocument || null);
  const isOpen = Boolean(expanded);

  if (button) {
    button.setAttribute('aria-expanded', String(isOpen));
    if (panel && panel.id && !button.hasAttribute('aria-controls')) {
      button.setAttribute('aria-controls', panel.id);
    }
    if (button.classList) button.classList.toggle('is-open', isOpen);
  }
  if (panel) {
    panel.hidden = !isOpen;
    if (panel.classList) panel.classList.toggle('is-open', isOpen);
  }
  return isOpen;
}

/**
 * Toggle a disclosure open/closed based on current aria-expanded.
 * @param {string|Element|null} buttonOrId Toggle button (or ID).
 * @param {string|Element|null} panelOrId Controlled panel (or ID).
 * @returns {boolean} New expanded state.
 */
export function toggleDisclosure(buttonOrId, panelOrId) {
  const button = resolveElement(buttonOrId);
  const current = button?.getAttribute('aria-expanded') === 'true';
  return setDisclosureState(buttonOrId, panelOrId, !current);
}

/**
 * Initialize delegated disclosure toggles.
 * Buttons must have `aria-expanded` and `aria-controls="panel-id"`
 * (or a `data-disclosure-target="panel-id"` attribute).
 * @param {Document|Element|null} [root] Root.
 * @returns {() => void} Cleanup function.
 */
export function initDisclosures(root) {
  const scope = resolveRoot(root);
  if (!scope || typeof scope.addEventListener !== 'function') return () => {};

  const onClick = (event) => {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    const button = target.closest('[aria-expanded][aria-controls], [data-disclosure-target]');
    if (!button) return;
    const panelId = button.getAttribute('data-disclosure-target') || button.getAttribute('aria-controls');
    const panel = resolveElement(panelId, scope);
    if (!panel) return;
    if (!button.hasAttribute('aria-expanded')) button.setAttribute('aria-expanded', 'false');
    toggleDisclosure(button, panel);
  };

  scope.addEventListener('click', onClick);
  return () => scope.removeEventListener('click', onClick);
}

/**
 * Announce a message through the aria-live region (default `#live-region`).
 * Uses textContent only — never HTML.
 * @param {string} message Message text.
 * @param {object} [options] Options.
 * @param {Document|Element|null} [options.root] Root to search.
 * @param {string} [options.regionId='live-region'] Live region ID.
 * @returns {boolean} True when announced.
 */
export function announce(message, options = {}) {
  const text = sanitizeString(message, 600);
  if (!text) return false;
  const scope = resolveRoot(options.root);
  if (!scope) return false;
  const regionId = options.regionId || 'live-region';
  const region = typeof scope.querySelector === 'function'
    ? scope.querySelector(`#${regionId}`)
    : null;
  if (!region) return false;
  // Clear first so repeated identical messages are still announced.
  region.textContent = '';
  region.textContent = text;
  return true;
}

/**
 * Move focus to an element safely.
 * @param {string|Element|null} target Element or ID.
 * @param {object} [options] Options.
 * @param {boolean} [options.preventScroll=true] Prevent scroll jump.
 * @returns {boolean} True if focused.
 */
export function focusElement(target, options = {}) {
  const el = resolveElement(target);
  if (!el || typeof el.focus !== 'function') return false;
  try {
    el.focus({ preventScroll: options.preventScroll !== false });
  } catch {
    el.focus();
  }
  return true;
}

/**
 * Keep Tab focus cycling inside a container (for dialogs/menus).
 * @param {Element|null} container Focus trap container.
 * @param {KeyboardEvent} event Keydown event.
 * @returns {boolean} True if focus was moved.
 */
export function trapFocus(container, event) {
  if (!container || !event || event.key !== 'Tab') return false;
  const focusable = Array.from(container.querySelectorAll(
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )).filter((el) => !el.hasAttribute('hidden'));
  if (focusable.length === 0) return false;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = container.ownerDocument?.activeElement || null;
  if (event.shiftKey && (active === first || !container.contains(active))) {
    if (typeof event.preventDefault === 'function') event.preventDefault();
    last.focus();
    return true;
  }
  if (!event.shiftKey && (active === last || !container.contains(active))) {
    if (typeof event.preventDefault === 'function') event.preventDefault();
    first.focus();
    return true;
  }
  return false;
}

/**
 * Initialize global keyboard shortcuts.
 * - Alt+1 … Alt+5: activate and focus workspace tabs.
 * - Alt+0: return focus to the tablist.
 * - Escape: invoke `options.onEscape` (e.g., close a dialog).
 * Shortcuts are ignored while typing in inputs unless Alt is held.
 * @param {Document|Element|null} [root] Root.
 * @param {object} [options] Options.
 * @param {(event: KeyboardEvent) => void} [options.onEscape] Escape handler.
 * @param {(event: KeyboardEvent) => void} [options.onHelp] Handler for `?`.
 * @returns {() => void} Cleanup function.
 */
export function initShortcuts(root, options = {}) {
  const scope = resolveRoot(root);
  if (!scope || typeof scope.addEventListener !== 'function') return () => {};
  const doc = typeof scope.ownerDocument !== 'undefined' && scope.ownerDocument ? scope.ownerDocument : scope;
  if (typeof doc.addEventListener !== 'function') return () => {};

  const onKeydown = (event) => {
    if (!event || typeof event.key !== 'string') return;
    const target = event.target;
    const tag = target && target.tagName ? String(target.tagName).toLowerCase() : '';
    const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(target?.isContentEditable);

    if (event.key === 'Escape' && typeof options.onEscape === 'function') {
      options.onEscape(event);
      return;
    }

    if (event.altKey && !event.ctrlKey && !event.metaKey && /^[1-5]$/.test(event.key)) {
      const tabs = getTabs(doc);
      const tab = tabs[Number(event.key) - 1];
      if (tab) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        activateTab(tab, { focus: true });
      }
      return;
    }

    if (event.altKey && event.key === '0' && !event.ctrlKey && !event.metaKey) {
      const tablist = typeof doc.querySelector === 'function' ? doc.querySelector('[role="tablist"]') : null;
      const active = tablist ? tablist.querySelector('[role="tab"][aria-selected="true"]') : null;
      if (active) {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        focusElement(active);
      }
      return;
    }

    if (event.key === '?' && !isTyping && !event.altKey && !event.ctrlKey && !event.metaKey && typeof options.onHelp === 'function') {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      options.onHelp(event);
    }
  };

  doc.addEventListener('keydown', onKeydown);
  return () => doc.removeEventListener('keydown', onKeydown);
}

/**
 * Open a `<dialog>` modal with focus management and optional trigger tracking.
 * @param {HTMLDialogElement|null} dialog Dialog element.
 * @param {HTMLElement|null} [trigger] Element that opened the dialog.
 * @returns {boolean} True if opened.
 */
export function openDialog(dialog, trigger = null) {
  if (!dialog) return false;
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
  dialog.dataset.triggerId = trigger?.id || '';
  const firstField = dialog.querySelector('input, button, select, textarea');
  if (firstField && typeof firstField.focus === 'function') firstField.focus();
  return true;
}

/**
 * Close a `<dialog>` modal and restore focus to its trigger when available.
 * @param {HTMLDialogElement|null} dialog Dialog element.
 * @param {HTMLElement|null} [triggerOverride] Explicit focus-return target.
 * @returns {boolean} True if closed.
 */
export function closeDialog(dialog, triggerOverride = null) {
  if (!dialog) return false;
  const doc = dialog.ownerDocument || (typeof document !== 'undefined' ? document : null);
  const trigger = triggerOverride
    || (doc && dialog.dataset?.triggerId ? doc.getElementById(dialog.dataset.triggerId) : null);
  if (typeof dialog.close === 'function' && dialog.open) dialog.close();
  else dialog.removeAttribute('open');
  if (trigger && typeof trigger.focus === 'function') trigger.focus();
  return true;
}
