const zar = new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR' });

export function money(cents) {
  return zar.format(cents / 100);
}

// Tiny DOM helper. Text is always set with textContent, never parsed as HTML.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.filter(Boolean));
  return node;
}

export function mediaUrl(base, filter) {
  return filter && filter !== 'none' ? `${base}?filter=${encodeURIComponent(filter)}` : base;
}
