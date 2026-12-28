export function requireValue<T>(value: T | null | undefined, description: string): T {
  if (value === null || value === undefined) throw new Error(`Missing ${description}`);
  return value;
}

export function requireElement(root: ParentNode, selector: string): HTMLElement {
  const element = root.querySelector(selector);
  if (!(element instanceof HTMLElement)) throw new Error(`Missing element ${selector}`);
  return element;
}

export function requireClosestElement(element: Element, selector: string): HTMLElement {
  const ancestor = element.closest(selector);
  if (!(ancestor instanceof HTMLElement)) throw new Error(`Missing ancestor ${selector}`);
  return ancestor;
}
