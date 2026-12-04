import DOMPurify from 'dompurify';
import katex from 'katex';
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
  small: [],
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
const keptClass = new RegExp(
  `^(?:pl-[\\w-]+|js-(?:inline|display)-math|highlight-source-[\\w-]+|markdown-alert(?:-(?:title|${[...alertIconMarkup.keys()].join('|')}))?)$`,
);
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
const linkSchemes = /^(?:https?|mailto):/i;
const addressAttributes = ['href', 'src'];
const allowedAttributes = [...new Set([...Object.values(attributesByTag).flat(), ...attributesOnEveryTag])];

const purify = DOMPurify(window);
purify.addHook('uponSanitizeAttribute', (node, data) => {
  if (!attributesOnEveryTag.includes(data.attrName) && !attributesByTag[node.localName]?.includes(data.attrName))
    data.keepAttr = false;
  if (data.attrName !== 'class') return;
  data.attrValue = data.attrValue
    .split(/\s+/)
    .filter(name => keptClass.test(name))
    .join(' ');
  if (!data.attrValue) data.keepAttr = false;
});

export function cleanForgeHtml(html: string): string {
  const container = document.createElement('template');
  container.innerHTML = purify.sanitize(html, {
    ALLOWED_TAGS: Object.keys(attributesByTag),
    ALLOWED_ATTR: allowedAttributes,
    ADD_URI_SAFE_ATTR: allowedAttributes.filter(attribute => !addressAttributes.includes(attribute)),
    ALLOWED_URI_REGEXP: linkSchemes,
    ADD_FORBID_CONTENTS: tagsDroppedWithContent,
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
  });
  const fragment = container.content;
  for (const media of fragment.querySelectorAll('img, video')) {
    const source = media.getAttribute('src');
    if (!source || !/^https:/i.test(source)) media.replaceWith(mediaLink(media));
    else if (media.localName === 'img') showImage(media, source);
    else {
      media.setAttribute('controls', '');
      media.setAttribute('preload', 'metadata');
    }
  }
  for (const math of fragment.querySelectorAll('math-renderer')) math.replaceWith(renderMath(math));
  for (const [type, icon] of alertIconMarkup)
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

export function linkFailedMedia(event: Event) {
  if (event.target instanceof Element && event.target.matches('img, video'))
    event.target.replaceWith(mediaLink(event.target));
}

function renderMath(math: Element): Node {
  const source = math.textContent.trim();
  const displayMode = math.classList.contains('js-display-math');
  const rendered = document.createElement('template');
  try {
    rendered.innerHTML = katex.renderToString(/^(\$\$?)(`?)([\s\S]*)\2\1$/.exec(source)?.[3] ?? source, {
      displayMode,
      throwOnError: true,
    });
  } catch (error) {
    if (!(error instanceof katex.ParseError)) throw error;
    const code = document.createElement('code');
    code.textContent = source;
    if (displayMode) code.className = 'forge-math-source';
    return code;
  }
  return rendered.content;
}

function showImage(image: Element, source: string) {
  image.setAttribute('referrerpolicy', 'no-referrer');
  if (image.closest('a')) return;
  const link = document.createElement('a');
  link.setAttribute('href', source);
  image.replaceWith(link);
  link.append(image);
}

function mediaLink(element: Element): Node {
  const source = element.getAttribute('src');
  const name = element.getAttribute('alt')?.trim() || source?.split('/').pop() || '';
  if (!source || !linkSchemes.test(source)) return document.createTextNode(element.getAttribute('alt') ?? '');
  if (element.parentElement?.closest('a')) return document.createTextNode(`${name} ↗`);
  const link = document.createElement('a');
  link.setAttribute('href', source);
  link.setAttribute('target', '_blank');
  link.setAttribute('rel', 'noreferrer');
  link.textContent = `${name} ↗`;
  return link;
}
