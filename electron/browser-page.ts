/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

import type { BrowserKey, BrowserScrollDirection } from './browser-protocol';

export interface PageActionInput {
  action: 'snapshot' | 'inspect' | 'click' | 'type' | 'press' | 'scroll' | 'wait';
  expectedUrl: string;
  ref?: string;
  text?: string;
  submit?: boolean;
  key?: BrowserKey;
  direction?: BrowserScrollDirection;
  amount?: number;
  ms?: number;
  waitText?: string;
  expectedElement?: string;
}

// This function also runs by itself in an isolated browser world.
export async function pageAction(input: PageActionInput) {
  type ElementRef = { element: HTMLElement; url: string };
  const context = globalThis as typeof globalThis & { __sigmaDeskElements?: Map<string, ElementRef> };
  if (location.href !== input.expectedUrl) {
    throw new Error('页面已切换，请重新获取网页快照。');
  }
  const selector = 'a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=textbox],[role=checkbox],[role=radio],[role=combobox],[contenteditable=true]';
  const compact = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max);
  const tagOf = (el: Element) => (el.tagName || '').toLowerCase();
  const winOf = (el: Element) => el.ownerDocument?.defaultView || window;
  const isFormInput = (el: Element): el is HTMLInputElement => tagOf(el) === 'input';
  const isTextArea = (el: Element): el is HTMLTextAreaElement => tagOf(el) === 'textarea';
  const isSelect = (el: Element): el is HTMLSelectElement => tagOf(el) === 'select';
  const isAnchor = (el: Element): el is HTMLAnchorElement => tagOf(el) === 'a';
  const isButton = (el: Element): el is HTMLButtonElement => tagOf(el) === 'button';

  const label = (element: HTMLElement) => {
    let labelText = '';
    if (isFormInput(element) || isTextArea(element) || isSelect(element)) {
      labelText = Array.from((element as HTMLInputElement).labels ?? [], (item) => item.innerText).join(' ');
    }
    return compact(
      element.getAttribute('aria-label') ||
      labelText ||
      element.getAttribute('placeholder') ||
      element.innerText ||
      element.getAttribute('title') ||
      (isFormInput(element) && /^(?:button|submit|reset)$/.test(element.type) ? element.value : ''),
      180,
    );
  };

  const visible = (element: HTMLElement) => {
    const view = winOf(element);
    const style = view.getComputedStyle(element);
    if (style.display === 'none' || style.visibility !== 'visible' || parseFloat(style.opacity || '1') <= 0.01) {
      return false;
    }
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && box.bottom > 0 && box.right > 0;
  };

  const describe = (element: HTMLElement) => {
    const name = label(element);
    const tag = tagOf(element);
    const role = element.getAttribute('role') || tag;
    const href = isAnchor(element) ? element.href : undefined;
    const inputType = isFormInput(element) ? (element.type || 'text').toLowerCase() : '';
    const autoComplete = isFormInput(element) ? (element.autocomplete || '').toLowerCase() : '';
    const fieldName = (element.getAttribute('name') || '').toLowerCase();
    const protectedInput = isFormInput(element) && (
      ['file', 'password', 'hidden'].includes(inputType) ||
      /password|one-time-code|cc-|credential|passcode/.test(autoComplete + ' ' + fieldName)
    );
    const unsafeLink = href && !/^https?:\/\//i.test(href);
    const sensitive = Boolean(
      protectedInput ||
      (isButton(element) && element.type === 'submit' && element.closest('form')) ||
      (isFormInput(element) && inputType === 'submit') ||
      /提交|确认|保存|删除|发送|付款|支付|购买|授权|转账|发布|退出|同意|submit|confirm|save|delete|send|pay|purchase|authorize|transfer|publish|sign out|agree/i.test(name)
    );
    return { name, role, href, protectedInput, unsafeLink: Boolean(unsafeLink), sensitive };
  };

  const scrollState = () => {
    const scroller = document.scrollingElement || document.documentElement || document.body;
    const viewportHeight = window.innerHeight || 0;
    const y = Math.round(window.scrollY || scroller?.scrollTop || 0);
    const scrollHeight = scroller?.scrollHeight || document.body?.scrollHeight || viewportHeight;
    const maxY = Math.max(0, Math.round(scrollHeight - viewportHeight));
    return { y, maxY, viewportHeight };
  };

  const dispatchKey = (target: Element, key: string) => {
    const codeMap: Record<string, string> = {
      Enter: 'Enter',
      Escape: 'Escape',
      Tab: 'Tab',
      Backspace: 'Backspace',
      ArrowDown: 'ArrowDown',
      ArrowUp: 'ArrowUp',
      PageDown: 'PageDown',
      PageUp: 'PageUp',
    };
    const keyCodeMap: Record<string, number> = {
      Enter: 13,
      Escape: 27,
      Tab: 9,
      Backspace: 8,
      ArrowDown: 40,
      ArrowUp: 38,
      PageDown: 34,
      PageUp: 33,
    };
    const ViewKeyboardEvent = winOf(target).KeyboardEvent || KeyboardEvent;
    const init: KeyboardEventInit = {
      key,
      code: codeMap[key] || key,
      keyCode: keyCodeMap[key] || 0,
      which: keyCodeMap[key] || 0,
      bubbles: true,
      cancelable: true,
      composed: true,
    };
    const downNotCancelled = target.dispatchEvent(new ViewKeyboardEvent('keydown', init));
    if (key === 'Enter' && downNotCancelled) {
      target.dispatchEvent(new ViewKeyboardEvent('keypress', init));
    }
    target.dispatchEvent(new ViewKeyboardEvent('keyup', init));
    return downNotCancelled;
  };

  const submitFormIfNeeded = (element: HTMLElement) => {
    const form = (element as HTMLInputElement).form || element.closest('form');
    if (!form) return false;
    if (typeof form.requestSubmit === 'function') {
      form.requestSubmit();
      return true;
    }
    if (typeof form.submit === 'function') {
      form.submit();
      return true;
    }
    return false;
  };

  if (input.action === 'snapshot') {
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(5)), (byte) => byte.toString(16).padStart(2, '0')).join('');
    const references = new Map<string, ElementRef>();
    context.__sigmaDeskElements = references;
    const elements: Array<{
      ref: string;
      name: string;
      role: string;
      href?: string;
      value?: string;
      checked?: boolean;
      disabled?: true;
      options?: Array<{ value: string; label: string; selected?: boolean }>;
    }> = [];
    const roots: Array<Document | ShadowRoot> = [document];
    for (const root of roots) {
      for (const node of root.querySelectorAll('*')) {
        if (node.shadowRoot && roots.length < 100) roots.push(node.shadowRoot);
        if (tagOf(node) === 'iframe' && roots.length < 100) {
          try {
            const childDoc = (node as HTMLIFrameElement).contentDocument;
            if (childDoc) roots.push(childDoc);
          } catch {
            // Cross-origin iframe is ignored safely.
          }
        }
        if (node.nodeType !== 1 || !node.matches(selector)) continue;
        const el = node as HTMLElement;
        if (!visible(el)) continue;
        const ref = 'e' + nonce + '-' + (elements.length + 1);
        const info = describe(el);
        references.set(ref, { element: el, url: location.href });

        const item: (typeof elements)[number] = {
          ref,
          name: info.name,
          role: info.role,
          ...(info.href && /^https?:\/\//i.test(info.href) ? { href: info.href.slice(0, 500) } : {}),
        };
        if (el.matches(':disabled,[aria-disabled=true]')) {
          item.disabled = true;
        }
        if (isFormInput(el) && (el.type === 'checkbox' || el.type === 'radio')) {
          item.checked = el.checked;
        } else if (el.hasAttribute('aria-checked')) {
          const ariaChecked = el.getAttribute('aria-checked');
          if (ariaChecked === 'true' || ariaChecked === 'false') item.checked = ariaChecked === 'true';
        }
        if (!info.protectedInput) {
          if (isFormInput(el) && !/^(?:button|submit|reset|checkbox|radio|image|file|password)$/i.test(el.type)) {
            if (el.value) item.value = el.value.slice(0, 120);
          } else if (isTextArea(el)) {
            if (el.value) item.value = el.value.slice(0, 120);
          } else if (isSelect(el)) {
            item.value = el.value.slice(0, 120);
            item.options = Array.from(el.options).slice(0, 30).map((opt) => ({
              value: opt.value.slice(0, 100),
              label: compact(opt.text || opt.label || opt.value, 100),
              ...(opt.selected ? { selected: true } : {}),
            }));
          } else if (el.isContentEditable) {
            const textVal = compact(el.innerText || el.textContent || '', 120);
            if (textVal) item.value = textVal;
          }
        }

        elements.push(item);
        if (elements.length >= 150) break;
      }
      if (elements.length >= 150) break;
    }
    const rawBodyText = (document.body?.innerText || '').replace(/\s+/g, ' ').trim();
    const textTruncated = rawBodyText.length > 9000;
    return {
      title: document.title.slice(0, 300),
      url: location.href,
      text: rawBodyText.slice(0, 9000),
      textTruncated,
      scroll: scrollState(),
      elements,
    };
  }

  if (input.action === 'scroll' && !input.ref) {
    const dir = input.direction || 'down';
    const current = scrollState();
    const step = typeof input.amount === 'number' && Number.isFinite(input.amount)
      ? Math.max(80, Math.min(4000, Math.round(input.amount)))
      : Math.max(200, Math.round((window.innerHeight || 720) * 0.8));
    if (dir === 'top') window.scrollTo({ top: 0 });
    else if (dir === 'bottom') window.scrollTo({ top: current.maxY });
    else if (dir === 'up') window.scrollBy({ top: -step });
    else window.scrollBy({ top: step });
    return { scrolled: dir, scroll: scrollState(), url: location.href };
  }

  if (input.action === 'wait') {
    const ms = typeof input.ms === 'number' && Number.isFinite(input.ms)
      ? Math.max(100, Math.min(5000, Math.round(input.ms)))
      : 1000;
    const needle = typeof input.waitText === 'string' ? input.waitText.trim() : '';
    const started = Date.now();
    if (!needle) {
      await new Promise((resolve) => setTimeout(resolve, ms));
      return { waitedMs: Date.now() - started, url: location.href };
    }
    while (true) {
      if (location.href !== input.expectedUrl) {
        return { waitedMs: Date.now() - started, matched: false, navigated: true, url: location.href };
      }
      if ((document.body?.innerText || '').includes(needle)) {
        return { waitedMs: Date.now() - started, matched: true, url: location.href };
      }
      if (Date.now() - started >= ms) {
        return { waitedMs: Date.now() - started, matched: false, url: location.href };
      }
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
  }

  if (input.action === 'press' && !input.ref) {
    const key = input.key || 'Enter';
    const allowedKeys = ['Enter', 'Escape', 'Tab', 'Backspace', 'ArrowDown', 'ArrowUp', 'PageDown', 'PageUp'];
    if (!allowedKeys.includes(key)) throw new Error('不支持的按键：' + key);
    const active = (document.activeElement && document.activeElement.nodeType === 1
      ? document.activeElement
      : document.body || document.documentElement) as HTMLElement;
    const notCancelled = dispatchKey(active, key);
    let submitted = false;
    if (key === 'Enter' && notCancelled && (isFormInput(active) || isTextArea(active))) {
      submitted = submitFormIfNeeded(active);
    } else if ((key === 'PageDown' || key === 'PageUp') && notCancelled) {
      const step = Math.max(200, Math.round((window.innerHeight || 720) * 0.8));
      window.scrollBy({ top: key === 'PageDown' ? step : -step });
    }
    return { pressed: key, ...(submitted ? { submitted: true } : {}), url: location.href };
  }

  const ref = input.ref ? context.__sigmaDeskElements?.get(input.ref) : undefined;
  if (!ref || ref.url !== location.href || !ref.element.isConnected || !visible(ref.element)) {
    throw new Error('元素已变化，请重新获取网页快照。');
  }

  const element = ref.element;
  const details = describe(element);
  const identity = JSON.stringify(details);
  if (input.action === 'inspect') return { ...details, identity };
  if (input.expectedElement !== identity) throw new Error('元素内容已改变，请刷新快照。');
  if (input.action === 'scroll') {
    element.scrollIntoView({ block: 'center', inline: 'nearest' });
    return { scrolledTo: details.name || details.role, scroll: scrollState(), url: location.href };
  }
  if (element.matches(':disabled,[aria-disabled=true]')) throw new Error('该控件当前不可用。');
  element.scrollIntoView({ block: 'nearest', inline: 'nearest' });

  if (input.action === 'press') {
    const key = input.key || 'Enter';
    const allowedKeys = ['Enter', 'Escape', 'Tab', 'Backspace', 'ArrowDown', 'ArrowUp', 'PageDown', 'PageUp'];
    if (!allowedKeys.includes(key)) throw new Error('不支持的按键：' + key);
    element.focus();
    const notCancelled = dispatchKey(element, key);
    let submitted = false;
    if (key === 'Enter' && notCancelled) {
      if (isFormInput(element) || isTextArea(element)) {
        submitted = submitFormIfNeeded(element);
      } else if (isButton(element) || isAnchor(element) || element.getAttribute('role') === 'button') {
        element.click();
      }
    }
    return { pressed: key, ...(submitted ? { submitted: true } : {}), url: location.href };
  }

  if (input.action === 'click') {
    if (details.unsafeLink || (isAnchor(element) && element.hasAttribute('download'))) {
      throw new Error('此链接需要在浏览器中手动打开。');
    }
    if (isAnchor(element) && element.target === '_blank') {
      (winOf(element).location || location).assign(element.href);
    } else {
      const view = winOf(element);
      const PointerEvt = view.PointerEvent || view.MouseEvent;
      const MouseEvt = view.MouseEvent;
      const rect = element.getBoundingClientRect();
      const coords = {
        clientX: Math.round(rect.left + rect.width / 2),
        clientY: Math.round(rect.top + rect.height / 2),
        bubbles: true,
        cancelable: true,
        composed: true,
        view,
      };
      if (PointerEvt) element.dispatchEvent(new PointerEvt('pointerdown', coords));
      if (MouseEvt) element.dispatchEvent(new MouseEvt('mousedown', coords));
      if (PointerEvt) element.dispatchEvent(new PointerEvt('pointerup', coords));
      if (MouseEvt) element.dispatchEvent(new MouseEvt('mouseup', coords));
      element.click();
    }
    return { clicked: details.name, url: location.href };
  }

  if (details.protectedInput) throw new Error('请在浏览器中手动填写此字段。');
  const value = input.text ?? '';
  element.focus();
  const doc = element.ownerDocument || document;
  const view = winOf(element) as Window & typeof globalThis;
  if (isFormInput(element) || isTextArea(element) || isSelect(element)) {
    if (('readOnly' in element && element.readOnly) || (isFormInput(element) && /button|submit|reset|checkbox|radio|image/i.test(element.type))) {
      throw new Error('该控件无法输入文字。');
    }
    if (isSelect(element) && !Array.from(element.options).some((option) => option.value === value)) {
      throw new Error('请选择有效的下拉选项值。');
    }
    const ctor = isFormInput(element)
      ? view.HTMLInputElement
      : isTextArea(element)
        ? view.HTMLTextAreaElement
        : view.HTMLSelectElement;
    const setter = Object.getOwnPropertyDescriptor(ctor.prototype, 'value')?.set;
    if (setter) setter.call(element, value);
    else (element as HTMLInputElement).value = value;
  } else if (element.isContentEditable) {
    let inserted = false;
    try {
      const selection = doc.getSelection();
      if (selection) {
        const range = doc.createRange();
        range.selectNodeContents(element);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      inserted = typeof doc.execCommand === 'function' && doc.execCommand('insertText', false, value);
    } catch {
      inserted = false;
    }
    if (!inserted) element.textContent = value;
  } else {
    throw new Error('该控件无法输入文字。');
  }
  const ViewEvent = view.Event || Event;
  element.dispatchEvent(new ViewEvent('input', { bubbles: true, composed: true }));
  element.dispatchEvent(new ViewEvent('change', { bubbles: true }));
  let submitted = false;
  if (input.submit) {
    const notCancelled = dispatchKey(element, 'Enter');
    if (notCancelled && !isSelect(element)) {
      submitted = submitFormIfNeeded(element);
    }
  }
  return { typed: true, ...(submitted ? { submitted: true } : {}), url: location.href };
}
