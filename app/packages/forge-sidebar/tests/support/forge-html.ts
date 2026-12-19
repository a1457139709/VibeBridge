import { testForgeUrl } from './forge';

export const highlightedTypeScriptBlock = `<div class="highlight highlight-source-ts notranslate position-relative overflow-auto" dir="auto"><pre><span class="pl-k">const</span> <span class="pl-s1">greeting</span> <span class="pl-c1">=</span> <span class="pl-s">"hi"</span><span class="pl-kos">;</span></pre><div class="zeroclipboard-container position-absolute right-0 top-0">
    <clipboard-copy aria-label="Copy" class="ClipboardButton btn js-clipboard-copy m-2 p-0" data-copy-feedback="Copied!" data-tooltip-direction="w" value="const greeting = &quot;hi&quot;;" tabindex="0" role="button">
      <svg aria-hidden="true" height="16" viewBox="0 0 16 16" version="1.1" width="16" class="octicon octicon-copy js-clipboard-copy-icon"><path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z"></path></svg>
    </clipboard-copy>
  </div></div>`;

export const highlightedTypeScriptClasses = ['highlight-source-ts', 'pl-k', 'pl-s1', 'pl-c1', 'pl-s', 'pl-kos'];

export const classesIn = (root: Element) =>
  [...root.querySelectorAll('[class]')].map(element => element.getAttribute('class'));

export const alertIcons = [
  ['note', 'octicon-info'],
  ['tip', 'octicon-light-bulb'],
  ['important', 'octicon-report'],
  ['warning', 'octicon-alert'],
  ['caution', 'octicon-stop'],
] as const;

export const alertTypes = alertIcons.map(([type]) => type);

export const alertIconByType = Object.fromEntries(alertIcons);

export const forgeAlert = (type: (typeof alertTypes)[number]) =>
  `<div class="markdown-alert markdown-alert-${type}" dir="auto"><p class="markdown-alert-title" dir="auto"><svg class="octicon ${alertIconByType[type]} mr-2" viewBox="0 0 16 16" version="1.1" width="16" height="16" aria-hidden="true"><path d="M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Z"></path></svg>${type}</p><p dir="auto">About ${type}.</p></div>`;

export const attachedImageUrl = `${testForgeUrl}/user-attachments/assets/4f1c2d9e-screenshot`;

export const attachedImage = `<p dir="auto"><a target="_blank" rel="noopener noreferrer" href="${attachedImageUrl}"><img src="${attachedImageUrl}" alt="Screenshot" style="max-width: 100%;"></a></p>`;

export const attachedVideoUrl = `${testForgeUrl}/user-attachments/assets/7b3e8a1f-recording`;

export const attachedVideo = `<details open="" class="details-reset border rounded-2"><summary class="px-3 py-2"><svg aria-hidden="true" height="16" viewBox="0 0 16 16" version="1.1" width="16" class="octicon octicon-device-camera-video"><path d="M16 3.75v8.5a.75.75 0 0 1-1.136.643L11 10.575v.675A1.75 1.75 0 0 1 9.25 13h-7.5A1.75 1.75 0 0 1 0 11.25v-6.5C0 3.784.784 3 1.75 3h7.5c.966 0 1.75.784 1.75 1.75v.675l3.864-2.318A.75.75 0 0 1 16 3.75Z"></path></svg><span aria-label="Video description recording.mp4" class="m-1">recording.mp4</span><span class="dropdown-caret"></span></summary><video src="${attachedVideoUrl}" data-canonical-src="${attachedVideoUrl}" controls="controls" muted="muted" class="d-block rounded-bottom-2 border-top width-fit" style="max-height:640px; min-height: 200px"></video></details>`;

export const sourcedVideoUrl = `${testForgeUrl}/user-attachments/assets/c5d2f7a0-walkthrough`;

export const sourcedVideo = `<video controls><source src="${sourcedVideoUrl}" type="video/mp4"></video>`;

export const pageImageUrl = 'https://example.com/page-preview.png';

export const unlinkedImageUrl = 'https://example.com/diagram.png';

const mathRenderer = (mode: 'inline' | 'display', source: string) =>
  `<math-renderer class="js-${mode}-math" style="display: ${mode === 'inline' ? 'inline' : 'block'}" data-static-url="${testForgeUrl}/static" data-run-id="8c41f0e2b7d95a3e6f1c0b4d2a9e7f53">${source}</math-renderer>`;

export const inlineMathTex = 'a &lt; b';
export const displayMathTex = '\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}';
export const unsupportedInlineMathSource = '$\\unsupportedmacro{x}$';
export const unsupportedDisplayMathSource = '$$\\unsupportedmacro{y}$$';

export const forgeMath = `<p dir="auto">Since ${mathRenderer('inline', `$${inlineMathTex}$`)} holds,</p>
<p dir="auto">${mathRenderer('display', `$$${displayMathTex}$$`)}</p>
<p dir="auto">and ${mathRenderer('inline', unsupportedInlineMathSource)} too.</p>
<p dir="auto">${mathRenderer('display', unsupportedDisplayMathSource)}</p>`;

export const renderedMathIn = (markdown: Element) => ({
  inline: [...markdown.querySelectorAll('p > .katex annotation')].map(tex => tex.textContent),
  display: [...markdown.querySelectorAll('.katex-display > .katex annotation')].map(tex => tex.textContent),
  source: [...markdown.querySelectorAll('code')].map(code => code.textContent),
});

export const expectedRenderedMath = {
  inline: ['a < b'],
  display: [displayMathTex],
  source: [unsupportedInlineMathSource, unsupportedDisplayMathSource],
};

const escapeHtml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const forgeRichBlock = (type: string, source: string) =>
  `<section class="js-render-needs-enrichment render-needs-enrichment position-relative" data-identity="820d314b-7554-45e1-8d2c-42be916d4085" data-host="${testForgeUrl}/viewscreen" data-src="${testForgeUrl}/viewscreen/markdown/${type}" data-type="${type}" aria-label="${type} rendered output container">
  <div class="js-render-enrichment-target" data-json="${escapeHtml(JSON.stringify({ data: source })).replaceAll('"', '&quot;')}" data-plain="${escapeHtml(source)}" dir="auto">
    <div class="render-plaintext-hidden" dir="auto">
      <pre lang="${type}" aria-label="Raw ${type} code" class="notranslate">${escapeHtml(source)}</pre>
    </div>
  </div>
  <span class="js-render-enrichment-loader d-flex flex-justify-center flex-items-center width-full" style="min-height:100px" role="presentation">
    <span data-view-component="true">
  <svg style="box-sizing: content-box; color: var(--color-icon-primary);" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" data-view-component="true" class="octospinner mx-auto tmp-mx-auto anim-rotate">
    <circle cx="8" cy="8" r="7" stroke="currentColor" stroke-opacity="0.25" stroke-width="2" vector-effect="non-scaling-stroke" fill="none"></circle>
    <path d="M15 8a7.002 7.002 0 00-7-7" stroke="currentColor" stroke-width="2" stroke-linecap="round" vector-effect="non-scaling-stroke"></path>
</svg>    <span class="sr-only">Loading</span>
</span>
  </span>
</section>`;

export const invalidMermaidSource = 'flowchart LR\n  A ==> B -->\n';
export const mapAndModelSources = {
  geojson: '{ "type": "Point", "coordinates": [102.0, 0.5] }\n',
  topojson: '{ "type": "Topology", "objects": {}, "arcs": [] }\n',
  stl: 'solid cube\n  facet normal 0 0 1\n  endfacet\nendsolid cube\n',
};

export const forgeRichBlocks = [
  forgeRichBlock('mermaid', invalidMermaidSource),
  ...Object.entries(mapAndModelSources).map(([type, source]) => forgeRichBlock(type, source)),
].join('\n');

export const richBlocksIn = (markdown: Element) =>
  [...markdown.children].map(block => ({
    language: block.querySelector('pre')?.getAttribute('lang'),
    shown: [...block.childNodes].map(node => node.textContent),
    forgeLink: block.querySelector('a')?.getAttribute('href'),
  }));

export const expectedRichBlocks = (itemUrl: string, linkText: string) => [
  { language: 'mermaid', shown: [invalidMermaidSource], forgeLink: undefined },
  ...Object.entries(mapAndModelSources).map(([language, source]) => ({
    language,
    shown: [source, linkText],
    forgeLink: itemUrl,
  })),
];
