const GITHUB_ORIGIN = 'https://github.com';

const DROPPED_TAGS = new Set([
  'applet',
  'audio',
  'base',
  'button',
  'canvas',
  'embed',
  'form',
  'frame',
  'frameset',
  'iframe',
  'img',
  'input',
  'link',
  'math',
  'meta',
  'noscript',
  'object',
  'option',
  'picture',
  'script',
  'select',
  'source',
  'style',
  'svg',
  'template',
  'textarea',
  'video',
]);

const ALLOWED_TAGS = new Set([
  'a',
  'b',
  'blockquote',
  'br',
  'code',
  'dd',
  'del',
  'details',
  'div',
  'dl',
  'dt',
  'em',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'kbd',
  'li',
  'ol',
  'p',
  'pre',
  's',
  'span',
  'strong',
  'sub',
  'summary',
  'sup',
  'table',
  'tbody',
  'td',
  'th',
  'thead',
  'tr',
  'ul',
]);

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatPlainText(text: string): string | null {
  const paragraphs = text
    .split(/\r?\n\s*\r?\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\r?\n/g, '<br>')}</p>`);
  return paragraphs.length > 0 ? paragraphs.join('') : null;
}

function sanitizeHref(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const resolved =
      trimmed.startsWith('/') && !trimmed.startsWith('//')
        ? new URL(trimmed, GITHUB_ORIGIN)
        : new URL(trimmed);
    return resolved.protocol === 'http:' || resolved.protocol === 'https:' ? resolved.href : null;
  } catch {
    return null;
  }
}

function appendSanitizedChildren(source: ParentNode, target: Node, doc: Document): void {
  for (const child of Array.from(source.childNodes)) {
    const sanitized = sanitizeNode(child, doc);
    if (sanitized) target.appendChild(sanitized);
  }
}

function sanitizeAnchor(element: Element, doc: Document): Node | null {
  const fragment = doc.createDocumentFragment();
  appendSanitizedChildren(element, fragment, doc);
  if (fragment.textContent.trim().length === 0) return null;

  const safeHref = sanitizeHref(element.getAttribute('href'));
  if (!safeHref) return fragment;

  const anchor = doc.createElement('a');
  anchor.setAttribute('href', safeHref);
  anchor.setAttribute('target', '_blank');
  anchor.setAttribute('rel', 'noopener noreferrer');
  anchor.appendChild(fragment);
  return anchor;
}

function sanitizeNode(node: Node, doc: Document): Node | null {
  if (node.nodeType === Node.TEXT_NODE) {
    return doc.createTextNode(node.textContent ?? '');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return null;

  const element = node as Element;
  const tag = element.tagName.toLowerCase();
  if (DROPPED_TAGS.has(tag)) return null;
  if (tag === 'a') return sanitizeAnchor(element, doc);

  if (!ALLOWED_TAGS.has(tag)) {
    const unwrapped = doc.createDocumentFragment();
    appendSanitizedChildren(element, unwrapped, doc);
    return unwrapped;
  }

  const clean = doc.createElement(tag);
  appendSanitizedChildren(element, clean, doc);
  return clean;
}

export function sanitizeReleaseNotes(notes: string | undefined): string | null {
  if (!notes) return null;
  const trimmed = notes.trim();
  if (!trimmed) return null;

  if (!/<[a-z][\s\S]*>/i.test(trimmed)) {
    return formatPlainText(trimmed);
  }

  const parsed = new DOMParser().parseFromString(trimmed, 'text/html');
  const container = parsed.createElement('div');
  appendSanitizedChildren(parsed.body, container, parsed);
  if (container.textContent.trim().length === 0) return null;
  return container.innerHTML;
}
