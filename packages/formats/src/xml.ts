/**
 * A small, tolerant XML reader for workout files. It handles elements, attributes, text,
 * comments, CDATA, processing instructions and the standard entities, which is all a ZWO file
 * uses. It does not handle DTDs or namespaces, and it does not run in or need a browser.
 */

export interface XmlElement {
  name: string;
  attributes: Record<string, string>;
  children: XmlElement[];
  /** Text directly inside the element, entities decoded, trimmed. */
  text: string;
}

export class XmlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XmlError';
  }
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith('#x')) return safeCodePoint(Number.parseInt(entity.slice(2), 16), match);
    if (entity.startsWith('#')) return safeCodePoint(Number.parseInt(entity.slice(1), 10), match);
    return NAMED_ENTITIES[entity] ?? match;
  });
}

function safeCodePoint(code: number, fallback: string): string {
  return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
    ? String.fromCodePoint(code)
    : fallback;
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\n/g, '&#10;');
}

const NAME = /[A-Za-z_:][\w:.-]*/y;
const ATTRIBUTE = /\s*([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;

/** Parse a document and return its root element. */
export function parseXml(source: string): XmlElement {
  let i = 0;
  const stack: XmlElement[] = [];
  const texts: string[][] = [];
  let root: XmlElement | null = null;

  const skipPast = (marker: string, what: string) => {
    const end = source.indexOf(marker, i);
    if (end < 0) throw new XmlError(`Unclosed ${what}`);
    const content = source.slice(i, end);
    i = end + marker.length;
    return content;
  };

  while (i < source.length) {
    const lt = source.indexOf('<', i);
    if (lt < 0) {
      texts.at(-1)?.push(source.slice(i));
      break;
    }
    if (lt > i) texts.at(-1)?.push(source.slice(i, lt));
    i = lt;

    if (source.startsWith('<!--', i)) {
      i += 4;
      skipPast('-->', 'comment');
    } else if (source.startsWith('<![CDATA[', i)) {
      i += 9;
      const content = skipPast(']]>', 'CDATA section');
      // CDATA is literal; mark it so entity decoding leaves it alone.
      texts.at(-1)?.push(content.replace(/&/g, '&amp;'));
    } else if (source.startsWith('<?', i) || source.startsWith('<!', i)) {
      i += 2;
      skipPast('>', 'declaration');
    } else if (source.startsWith('</', i)) {
      i += 2;
      NAME.lastIndex = i;
      const match = NAME.exec(source);
      if (!match) throw new XmlError(`Bad closing tag at ${i}`);
      i = NAME.lastIndex;
      skipPast('>', 'closing tag');
      const element = stack.pop();
      if (!element || element.name !== match[0]) {
        throw new XmlError(`Closing tag </${match[0]}> does not match <${element?.name ?? ''}>`);
      }
      element.text = decodeEntities((texts.pop() ?? []).join('')).trim();
    } else {
      i += 1;
      NAME.lastIndex = i;
      const match = NAME.exec(source);
      if (!match) throw new XmlError(`Bad tag at ${i}`);
      i = NAME.lastIndex;
      const element: XmlElement = { name: match[0], attributes: {}, children: [], text: '' };
      for (;;) {
        ATTRIBUTE.lastIndex = i;
        const attribute = ATTRIBUTE.exec(source);
        if (!attribute) break;
        element.attributes[attribute[1]!] = decodeEntities(attribute[2] ?? attribute[3] ?? '');
        i = ATTRIBUTE.lastIndex;
      }
      while (i < source.length && /\s/.test(source[i]!)) i++;
      let selfClosing = false;
      if (source.startsWith('/>', i)) {
        selfClosing = true;
        i += 2;
      } else if (source[i] === '>') {
        i += 1;
      } else {
        throw new XmlError(`Bad attribute in <${element.name}> at ${i}`);
      }

      const parent = stack.at(-1);
      if (parent) parent.children.push(element);
      else if (root) throw new XmlError('More than one root element');
      else root = element;

      if (!selfClosing) {
        stack.push(element);
        texts.push([]);
      }
    }
  }

  if (stack.length > 0) throw new XmlError(`Unclosed <${stack.at(-1)!.name}>`);
  if (!root) throw new XmlError('No root element');
  return root;
}
