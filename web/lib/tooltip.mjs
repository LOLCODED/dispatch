const controls = 'button,a[href],summary,[role=button],[role=switch],[role=tab],[role=radio],[role=menuitem]', named = `${controls},[title]:not(iframe),[role=img][aria-label],svg[aria-label]`;
const words = element => (element.innerText ?? element.textContent ?? '').trim();
const plain = text => text.replace(/\s+/g, ' ').trim().toLowerCase();

export const tooltipTarget = node => node?.closest?.(named) ?? null;

// The words to show for an element, or nothing when the same words are already on it or it brings its own tooltip.
export function tooltipFor(element) {
  if (element.closest('[data-tooltip]')) return null;
  const title = element.getAttribute('title')?.trim(), label = title || element.getAttribute('aria-label')?.trim(), visible = words(element);
  if (!label || plain(visible) === plain(label)) return null;
  return title || !visible ? label : null;
}

// A control with only an icon and no name leaves people guessing, so a test looks for these on every screen.
export function namelessIcons(root) {
  return [...root.querySelectorAll(controls)].filter(element => element.checkVisibility() && element.querySelector('svg') && !words(element) && !element.getAttribute('title') && !element.getAttribute('aria-label') && !element.getAttribute('aria-labelledby'))
    .map(element => element.outerHTML.slice(0, 160));
}
