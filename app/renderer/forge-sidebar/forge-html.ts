import DOMPurify from 'dompurify';
import type { Translate } from '../../shared/localization/localization';
import { alertIconMarkup } from './forge-alert-icons';

const attributesByTag: Record<string, readonly string[]> = {
  a: ['href'],
  abbr: [],
  b: [],
  blockquote: [],
  br: [],
  code: [],
  dd: [],
  del: [],
  details: ['open'],
  div: [],
  dl: [],
  dt: [],
  em: [],
  h1: [],
  h2: [],
  h3: [],
  h4: [],
  h5: [],
  h6: [],
  hr: [],
  i: [],
  img: ['src', 'alt'],
  input: ['type', 'checked'],
  ins: [],
  kbd: [],
  li: [],
  mark: [],
  'math-renderer': [],
  ol: ['start'],
  p: [],
  pre: [],
  q: [],
  s: [],
  samp: [],
  section: ['data-type'],
  small: [],
  source: ['src'],
  span: [],
  strong: [],
  sub: [],
  summary: [],
  sup: [],
  table: [],
  tbody: [],
  td: ['align', 'colspan', 'rowspan'],
  tfoot: [],
  th: ['align', 'colspan', 'rowspan'],
  thead: [],
  tr: [],
  ul: [],
  var: [],
  video: ['src'],
};
const attributesOnEveryTag = ['title', 'class', 'style'];
const allowedClassPattern =
  /^(?:pl-[\w-]+|js-(?:inline|display)-math|highlight-source-[\w-]+|markdown-alert(?:-(?:title|note|tip|important|warning|caution))?)$/;
const tagsDroppedWithContent = [
  'script',
  'style',
  'link',
  'meta',
  'base',
  'title',
  'head',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'template',
  'noscript',
  'svg',
  'math',
  'form',
  'textarea',
  'select',
  'option',
  'button',
  'canvas',
  'audio',
  'track',
  'portal',
];
const linkSchemePattern = /^(?:https?|mailto):/i;
const addressAttributes = ['href', 'src'];
const allowedAttributes = [...new Set([...Object.values(attributesByTag).flat(), ...attributesOnEveryTag])];

const purify = DOMPurify(window);
purify.addHook('uponSanitizeAttribute', (node, data) => {
  if (!attributesOnEveryTag.includes(data.attrName) && !attributesByTag[node.localName]?.includes(data.attrName))
    data.keepAttr = false;
  if (data.attrName !== 'class') return;
  data.attrValue = data.attrValue
    .split(/\s+/)
    .filter(name => allowedClassPattern.test(name))
    .join(' ');
  if (!data.attrValue) data.keepAttr = false;
});

export type ItemOnForge = { url: string; forge: string };

let drawnDiagramCount = 0;
let mermaidPromise: Promise<typeof import('mermaid').default> | undefined;
let mermaidLook: string | undefined;

export function sanitizeForgeHtml(html: string, item: ItemOnForge, t: Translate): string {
  const container = document.createElement('template');
  container.innerHTML = purify.sanitize(html, {
    ALLOWED_TAGS: Object.keys(attributesByTag),
    ALLOWED_ATTR: allowedAttributes,
    ADD_URI_SAFE_ATTR: allowedAttributes.filter(attribute => !addressAttributes.includes(attribute)),
    ALLOWED_URI_REGEXP: linkSchemePattern,
    ADD_FORBID_CONTENTS: tagsDroppedWithContent,
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
  });
  const fragment = container.content;
  for (const media of fragment.querySelectorAll('img, video')) {
    const address = readMediaAddress(media);
    if (!address || !/^https:/i.test(address)) replaceWithMediaLink(media, t);
    else if (media.localName === 'img') linkImageToItsAddress(media, address);
    else {
      media.replaceChildren();
      media.setAttribute('src', address);
      media.setAttribute('controls', '');
      media.setAttribute('preload', 'metadata');
    }
  }
  for (const source of fragment.querySelectorAll('source')) source.remove();
  for (const math of fragment.querySelectorAll('math-renderer')) math.replaceWith(toPendingMath(math));
  const linkToItem = document.createElement('a');
  linkToItem.setAttribute('href', item.url);
  linkToItem.textContent = t('openOnForge', { forge: item.forge });
  for (const block of fragment.querySelectorAll('section')) {
    const type = block.getAttribute('data-type');
    if (type !== null) block.replaceWith(toRichBlockSource(block, type, linkToItem));
  }
  for (const [type, icon] of Object.entries(alertIconMarkup))
    for (const title of fragment.querySelectorAll(`.markdown-alert-${type} > .markdown-alert-title`))
      title.insertAdjacentHTML('afterbegin', icon);
  for (const link of fragment.querySelectorAll('a[href]')) {
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noreferrer');
  }
  for (const input of fragment.querySelectorAll('input')) {
    if (input.getAttribute('type') === 'checkbox') input.setAttribute('disabled', '');
    else input.remove();
  }
  return container.innerHTML;
}

export function attachForgeMarkdownRendering(markdown: Element, t: Translate): () => void {
  const linkFailedMedia = (event: Event) => {
    if (event.target instanceof Element && event.target.matches('img, video')) replaceWithMediaLink(event.target, t);
  };
  const drawing = new AbortController();
  markdown.addEventListener('error', linkFailedMedia, true);
  void drawDiagrams(markdown, drawing.signal);
  void drawMaths(markdown, drawing.signal);
  return () => {
    drawing.abort();
    markdown.removeEventListener('error', linkFailedMedia, true);
  };
}

async function drawDiagrams(markdown: Element, signal: AbortSignal) {
  const diagrams = [...markdown.querySelectorAll('.forge-diagram[aria-busy="true"]')];
  if (!diagrams.length) return;
  let mermaid;
  try {
    mermaid = await loadAndConfigureMermaid(markdown);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    if (!signal.aborted) for (const diagram of diagrams) diagram.removeAttribute('aria-busy');
    return;
  }
  for (const diagram of diagrams) {
    let svg: string | null;
    try {
      svg = (await mermaid.render(`forge-diagram-${++drawnDiagramCount}`, diagram.textContent)).svg;
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      svg = null;
    }
    if (signal.aborted) return;
    if (svg !== null) diagram.innerHTML = svg;
    diagram.removeAttribute('aria-busy');
  }
}

async function loadAndConfigureMermaid(markdown: Element) {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'default';
  const { fontFamily, fontSize: cssFontSize } = getComputedStyle(markdown);
  const fontSize = parseFloat(cssFontSize);
  const look = `${theme} ${cssFontSize} ${fontFamily}`;
  mermaidPromise ??= import('mermaid').then(module => module.default);
  let mermaid;
  try {
    mermaid = await mermaidPromise;
  } catch (error) {
    mermaidPromise = undefined;
    throw error;
  }
  if (mermaidLook !== look) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme,
      fontFamily,
      fontSize,
      themeVariables: { fontFamily, fontSize: cssFontSize },
      sequence: {
        actorFontFamily: fontFamily,
        actorFontSize: fontSize,
        messageFontFamily: fontFamily,
        messageFontSize: fontSize,
        noteFontFamily: fontFamily,
        noteFontSize: fontSize,
      },
    });
    mermaidLook = look;
  }
  return mermaid;
}

async function drawMaths(markdown: Element, signal: AbortSignal) {
  const maths = [...markdown.querySelectorAll('.forge-math[aria-busy="true"]')];
  if (!maths.length) return;
  let renderTex;
  try {
    ({ renderTex } = await import('./katex-math'));
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    renderTex = () => null;
  }
  if (signal.aborted) return;
  for (const math of maths) {
    const source = math.textContent;
    const rendered = renderTex(
      /^(\$\$?)(`?)([\s\S]*)\2\1$/.exec(source)?.[3] ?? source,
      math.classList.contains('forge-display-math'),
    );
    if (rendered) math.replaceWith(rendered);
    else math.removeAttribute('aria-busy');
  }
}

function toPendingMath(math: Element): Element {
  const code = document.createElement('code');
  code.className = math.classList.contains('js-display-math') ? 'forge-math forge-display-math' : 'forge-math';
  code.setAttribute('aria-busy', 'true');
  code.textContent = math.textContent.trim();
  return code;
}

function toRichBlockSource(block: Element, type: string, linkToItem: Element): Node {
  const source = [...block.querySelectorAll('pre')].map(pre => pre.textContent).join('');
  const replacement = document.createElement('div');
  replacement.append(buildSourceBlock(type, source));
  if (type === 'mermaid') {
    replacement.className = 'forge-diagram';
    replacement.setAttribute('aria-busy', 'true');
    return replacement;
  }
  replacement.className = 'forge-rich-block';
  replacement.append(linkToItem.cloneNode(true));
  return replacement;
}

function buildSourceBlock(language: string, source: string) {
  const block = document.createElement('pre');
  block.setAttribute('lang', language);
  const code = document.createElement('code');
  code.textContent = source;
  block.append(code);
  return block;
}

function linkImageToItsAddress(image: Element, address: string) {
  image.setAttribute('referrerpolicy', 'no-referrer');
  if (image.closest('a')) return;
  const link = document.createElement('a');
  link.setAttribute('href', address);
  image.replaceWith(link);
  link.append(image);
}

function readMediaAddress(media: Element) {
  return media.getAttribute('src') ?? media.querySelector('source[src]')?.getAttribute('src') ?? null;
}

function replaceWithMediaLink(media: Element, t: Translate) {
  const address = readMediaAddress(media);
  if (!address || !linkSchemePattern.test(address)) return media.replaceWith(media.getAttribute('alt') ?? '');
  const label = t('openMedia', { name: media.getAttribute('alt')?.trim() || address.split('/').pop() || address });
  const holder = media.parentElement?.closest('a');
  if (holder && (holder.textContent.trim() || holder.querySelectorAll('img, video').length > 1))
    return media.replaceWith(label);
  const link = document.createElement('a');
  link.setAttribute('href', address);
  link.setAttribute('target', '_blank');
  link.setAttribute('rel', 'noreferrer');
  link.textContent = label;
  (holder ?? media).replaceWith(link);
}
