import katex from 'katex';
import './forge-katex.css';

export function renderTex(tex: string, displayMode: boolean): DocumentFragment | null {
  const rendered = document.createElement('template');
  try {
    rendered.innerHTML = katex.renderToString(tex, { displayMode, throwOnError: true });
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return null;
  }
  return rendered.content;
}
