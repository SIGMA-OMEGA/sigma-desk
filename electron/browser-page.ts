/// <reference lib="dom" />
/// <reference lib="dom.iterable" />

export interface PageActionInput {
  action: 'snapshot' | 'inspect' | 'click' | 'type';
  expectedUrl: string;
  ref?: string;
  text?: string;
  expectedElement?: string;
}

// This function also runs by itself in an isolated browser world.
export function pageAction(input: PageActionInput) {
  type ElementRef = { element: HTMLElement; url: string };
  const context = globalThis as typeof globalThis & { __sigmaDeskElements?: Map<string, ElementRef> };
  if (location.href !== input.expectedUrl) {
    throw new Error('页面已切换，请重新获取网页快照。');
  }
  const selector = 'a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=textbox],[role=checkbox],[role=radio],[role=combobox],[contenteditable=true]';
  const compact = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max);
  const label = (element: HTMLElement) => compact(
    element.getAttribute('aria-label') ||
    (element instanceof HTMLInputElement ? Array.from(element.labels ?? [], (item) => item.innerText).join(' ') : '') ||
    element.getAttribute('placeholder') || element.innerText || element.getAttribute('title') ||
    (element instanceof HTMLInputElement && /^(?:button|submit|reset)$/.test(element.type) ? element.value : ''),
    180,
  );
  const visible = (element: HTMLElement) => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return box.width > 0 && box.height > 0 && style.visibility === 'visible' && box.bottom > 0 && box.right > 0;
  };
  const describe = (element: HTMLElement) => {
    const name = label(element);
    const role = element.getAttribute('role') || element.tagName.toLowerCase();
    const href = element instanceof HTMLAnchorElement ? element.href : undefined;
    const protectedInput = element instanceof HTMLInputElement && (
      ['file', 'password', 'hidden'].includes(element.type) ||
      /password|one-time-code|cc-|credential|passcode/.test(element.autocomplete + ' ' + element.name.toLowerCase())
    );
    const unsafeLink = href && !/^https?:\/\//i.test(href);
    const sensitive = Boolean(
      protectedInput || element.closest('form') && element instanceof HTMLButtonElement && element.type === 'submit' ||
      element instanceof HTMLInputElement && element.type === 'submit' ||
      /提交|确认|保存|删除|发送|付款|支付|购买|授权|转账|发布|退出|同意|submit|confirm|save|delete|send|pay|purchase|authorize|transfer|publish|sign out|agree/i.test(name)
    );
    return { name, role, href, protectedInput, unsafeLink: Boolean(unsafeLink), sensitive };
  };

  if (input.action === 'snapshot') {
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(5)), (byte) => byte.toString(16).padStart(2, '0')).join('');
    const references = new Map<string, ElementRef>();
    context.__sigmaDeskElements = references;
    const elements: Array<{ ref: string; name: string; role: string; href?: string }> = [];
    const roots: Array<Document | ShadowRoot> = [document];
    for (const root of roots) {
      for (const node of root.querySelectorAll('*')) {
        if (node.shadowRoot && roots.length < 100) roots.push(node.shadowRoot);
        if (!(node instanceof HTMLElement) || !node.matches(selector) || !visible(node)) continue;
        const ref = 'e' + nonce + '-' + (elements.length + 1);
        const { name, role, href } = describe(node);
        references.set(ref, { element: node, url: location.href });
        elements.push({ ref, name, role, ...(href && /^https?:\/\//i.test(href) ? { href: href.slice(0, 500) } : {}) });
        if (elements.length >= 150) break;
      }
      if (elements.length >= 150) break;
    }
    return { title: document.title.slice(0, 300), url: location.href, text: compact(document.body?.innerText || '', 9000), elements };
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
  if (element.matches(':disabled,[aria-disabled=true]')) throw new Error('该控件当前不可用。');
  element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (input.action === 'click') {
    if (details.unsafeLink || (element instanceof HTMLAnchorElement && element.hasAttribute('download'))) {
      throw new Error('此链接需要在浏览器中手动打开。');
    }
    if (element instanceof HTMLAnchorElement && element.target === '_blank') location.assign(element.href);
    else element.click();
    return { clicked: details.name, url: location.href };
  }

  if (details.protectedInput) throw new Error('请在浏览器中手动填写此字段。');
  const value = input.text ?? '';
  element.focus();
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) {
    if (('readOnly' in element && element.readOnly) || (element instanceof HTMLInputElement && /button|submit|reset|checkbox|radio|image/i.test(element.type))) {
      throw new Error('该控件无法输入文字。');
    }
    if (element instanceof HTMLSelectElement && !Array.from(element.options).some((option) => option.value === value)) {
      throw new Error('请选择有效的下拉选项值。');
    }
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')?.set;
    setter?.call(element, value);
  } else if (element.isContentEditable) {
    element.textContent = value;
  } else {
    throw new Error('该控件无法输入文字。');
  }
  element.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
  return { typed: true, url: location.href };
}
