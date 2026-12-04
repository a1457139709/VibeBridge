import DOMPurify from 'dompurify';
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
  ol: ['start'],
  p: [],
  pre: [],
  q: [],
  s: [],
  samp: [],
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
const attributesOnEveryTag = ['title', 'class'];
const keptClass = new RegExp(
  `^(?:pl-[\\w-]+|highlight-source-[\\w-]+|markdown-alert(?:-(?:title|${[...alertIconMarkup.keys()].join('|')}))?)$`,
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
  for (const media of fragment.querySelectorAll('img, video, source')) media.replaceWith(mediaLink(media));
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

function mediaLink(element: Element): Node {
  const source = element.getAttribute('src');
  const name = element.getAttribute('alt')?.trim() || source?.split('/').pop() || '';
  if (!source || !linkSchemes.test(source)) return document.createTextNode(element.getAttribute('alt') ?? '');
  if (element.parentElement?.closest('a')) return document.createTextNode(`${name} ↗`);
  const link = document.createElement('a');
  link.setAttribute('href', source);
  link.textContent = `${name} ↗`;
  return link;
}
