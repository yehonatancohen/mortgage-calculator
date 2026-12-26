/**
 * Keeps what a visitor enters, and what is computed from it, out of Microsoft Clarity recordings.
 *
 * Calculator roots carry data-clarity-mask, so anything added inside one is masked. Masking covers
 * text and input values only, so four things are handled here:
 *  - style and ARIA attributes are sent as they are: figure-dependent CSS variables go through
 *    setPrivateVar, and sliders beside a text field carry no aria-valuetext;
 *  - on 'change', Clarity sends a short hash of the value even when masked, and a number can be
 *    recovered from its hash by trying them all;
 *  - the pointer's place on a slider gives the amount, so pointer events on sliders are stopped;
 *  - labels, headings and buttons inside a masked root are unmasked again, to keep replays readable.
 */
const rules = new WeakMap<Element, CSSStyleRule>();
let sheet: CSSStyleSheet | undefined;
let count = 0;

/** Like el.style.setProperty, but the value never appears in the DOM: it lives on a CSS rule. */
export function setPrivateVar(el: HTMLElement, name: string, value: string) {
  let rule = rules.get(el);
  if (!rule) {
    if (!sheet) {
      // Not empty and without attributes: Clarity then records this text, not the rules.
      const style = document.createElement('style');
      style.textContent = '/* live values */';
      document.head.appendChild(style);
      sheet = style.sheet!;
    }
    el.dataset.pv = String(++count);
    rule = sheet.cssRules[sheet.insertRule(`[data-pv="${count}"]{}`, sheet.cssRules.length)] as CSSStyleRule;
    rules.set(el, rule);
  }
  // Important, so it wins over the default in the element's style attribute.
  rule.style.setProperty(name, value, 'important');
}

const TYPED = 'textarea, input:not([type="checkbox"], [type="radio"])';
/** What Clarity records of the pointer. Where it is on a slider gives the amount. Our own code uses pointer events. */
const POINTER = ['mousedown', 'mouseup', 'mousemove', 'click', 'dblclick', 'touchstart', 'touchmove', 'touchend', 'touchcancel'];

/** Static text only. Never an element that wraps a slider: unmasking it would unmask its value. */
const STATIC = [
  'h2, h3, legend, summary, button, caption, dt, thead th, th[scope="row"]:not(:has(bdi))',
  'label:not(:has(input[type="range"], input[type="checkbox"], input[type="radio"]))',
  '.field__label, .result__label, .disclaimer, .slider-scale, .question__hint, .q-count, .compare__label',
  '.track__field > span:first-child, .check > span, .scan, .meter__head, p.disclosure__body, a[data-wa]',
  // The thank-you stage stays masked (it greets by name); its fixed lines do not.
  '[data-lead], [data-alert], .lead__done > :not(.lead__title), .cpi-since__actions a, [data-refi-link]',
];

export function initRecordingPrivacy() {
  // Capture on window runs before Clarity's listener on document. The calculators follow 'input'.
  addEventListener('change', (e) => { if (e.target instanceof Element && e.target.matches(TYPED)) e.stopImmediatePropagation(); }, true);
  for (const type of POINTER) addEventListener(type, (e) => { if (e.target instanceof Element && e.target.matches('input[type="range"]')) e.stopImmediatePropagation(); }, { capture: true, passive: true });

  const scopes = [...document.querySelectorAll('[data-clarity-mask]')].flatMap((root) => [root, ...[...root.querySelectorAll('template')].map((t) => t.content)]);
  for (const selector of STATIC) {
    try {
      for (const scope of scopes) scope.querySelectorAll('*').forEach((el) => el.matches(selector) && el.setAttribute('data-clarity-unmask', 'true'));
    } catch {
      // A browser without :has() keeps these masked.
    }
  }
}
