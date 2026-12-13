import { fromMarkdown } from 'mdast-util-from-markdown';
import { parseFragment, type DefaultTreeAdapterMap } from 'parse5';
import type { Note, NoteType, NoteReference } from './notes.js';

export type TextPart = { start: number; end: number } & (
  | { kind: 'text'; text: string }
  | { kind: 'reference'; targetId: string }
);

function escaped(text: string, index: number) {
  let count = 0;
  while (index > 0 && text[--index] === '\\') count++;
  return count % 2 === 1;
}

// Deliberately a source preview, not a Markdown/HTML renderer. These ranges are
// literal in both preview and index. No markup is ever executed by the client.
function literalRanges(text: string, format: Note['textFormat']) {
  const ranges: [number, number][] = [];
  if (format === 'plain') return ranges;
  if (format === 'markdown') {
    const walk = (
      node: ReturnType<typeof fromMarkdown> | ReturnType<typeof fromMarkdown>['children'][number],
    ) => {
      if (
        ['code', 'inlineCode', 'definition', 'image', 'imageReference'].includes(node.type) &&
        node.position
      ) {
        ranges.push([node.position.start.offset!, node.position.end.offset!]);
      } else if ('children' in node) {
        if (node.type === 'link' && node.position) {
          // Keep link labels searchable, but never interpret a URL/title as a note reference.
          let start = node.position.start.offset!;
          for (const child of node.children) {
            if (child.position) {
              ranges.push([start, child.position.start.offset!]);
              start = child.position.end.offset!;
            }
          }
          ranges.push([start, node.position.end.offset!]);
        }
        for (const child of node.children) walk(child);
      }
    };
    walk(fromMarkdown(text));
  }
  // Mask Markdown code before parsing HTML so an example <pre> cannot swallow
  // actual text after the code block. Offsets remain those of the stored source.
  let htmlSource = text;
  for (const [start, end] of ranges)
    htmlSource =
      htmlSource.slice(0, start) +
      htmlSource.slice(start, end).replace(/[^\r\n]/g, ' ') +
      htmlSource.slice(end);
  for (const tag of htmlSource.matchAll(
    /<!--[\s\S]*?(?:-->|$)|<![^>]*(?:>|$)|<\/?[a-zA-Z][\w:-]*(?:[^>"']|"[^"]*"|'[^']*')*(?:>|$)/g,
  )) {
    ranges.push([tag.index, tag.index + tag[0].length]);
  }
  const walkHtml = (node: DefaultTreeAdapterMap['node']) => {
    const location = 'sourceCodeLocation' in node ? node.sourceCodeLocation : undefined;
    if ('tagName' in node && node.sourceCodeLocation) {
      const elementLocation = node.sourceCodeLocation;
      if (['code', 'pre', 'script', 'style', 'textarea', 'title'].includes(node.tagName)) {
        ranges.push([
          elementLocation.startOffset,
          elementLocation.endTag ? elementLocation.endOffset : text.length,
        ]);
        return;
      }
      if (elementLocation.startTag)
        ranges.push([elementLocation.startTag.startOffset, elementLocation.startTag.endOffset]);
      if (elementLocation.endTag)
        ranges.push([elementLocation.endTag.startOffset, elementLocation.endTag.endOffset]);
    } else if (node.nodeName === '#comment' && location) {
      ranges.push([location.startOffset, location.endOffset]);
    }
    if ('childNodes' in node) for (const child of node.childNodes) walkHtml(child);
    if ('content' in node) walkHtml(node.content);
  };
  walkHtml(parseFragment(htmlSource, { sourceCodeLocationInfo: true }));
  return ranges.sort((a, b) => a[0] - b[0]);
}

export function parseReferences(text: string, format: Note['textFormat']): TextPart[] {
  const ranges = literalRanges(text, format);
  const parts: TextPart[] = [];
  let position = 0;
  for (const match of text.matchAll(/(?<!\[)\[\[([^[\]\s<>]+)\]\](?!\])/g)) {
    const start = match.index,
      end = start + match[0].length;
    if (ranges.some(([a, b]) => start < b && end > a)) continue;
    const isEscaped = escaped(text, start);
    const textEnd = isEscaped ? start - 1 : start;
    if (textEnd > position)
      parts.push({
        kind: 'text',
        start: position,
        end: textEnd,
        text: text.slice(position, textEnd),
      });
    parts.push(
      isEscaped
        ? { kind: 'text', start: textEnd, end, text: match[0] }
        : { kind: 'reference', start, end, targetId: match[1] },
    );
    position = end;
  }
  if (position < text.length)
    parts.push({ kind: 'text', start: position, end: text.length, text: text.slice(position) });
  return parts;
}

export function noteReferences(note: Note): NoteReference[] {
  if (note.deletedAt) return [];
  return [
    ...new Set(
      parseReferences(note.text, note.textFormat).flatMap((part) =>
        part.kind === 'reference' ? [part.targetId] : [],
      ),
    ),
  ].map((targetId) => ({ sourceId: note.id, targetId }));
}

export function referenceTarget(id: string, notes: Note[], types: NoteType[]) {
  return notes.find(
    (note) =>
      note.id === id &&
      !note.deletedAt &&
      types.some((type) => type.id === note.typeId && !type.deletedAt && type.referenceable),
  );
}

export function referenceSearch(
  text: string,
  format: Note['textFormat'],
  cursor: number,
  notes: Note[],
  types: NoteType[],
) {
  const prefix = text.slice(0, cursor);
  const symbols = [
    ...new Set(
      types
        .filter((t) => t.referenceable && !t.deletedAt && t.searchSymbol)
        .map((t) => t.searchSymbol),
    ),
  ]
    .map((symbol) => ({ symbol, start: prefix.lastIndexOf(symbol) }))
    .sort((a, b) => b.start - a.start || b.symbol.length - a.symbol.length);
  for (const { symbol, start } of symbols) {
    if (start < 0 || (start > 0 && !/\s|[([{]/.test(text[start - 1])) || escaped(text, start))
      continue;
    const rawQuery = prefix.slice(start + symbol.length);
    const query = rawQuery.trim();
    if (!/^(?:[\p{L}\p{N}]{2}|\+\p{N}{2})/u.test(query) || /[\r\n[\]<>]/.test(rawQuery)) continue;
    if (literalRanges(text, format).some(([a, b]) => start >= a && start < b)) continue;
    const matchingTypes = types.filter(
      (t) => !t.deletedAt && t.referenceable && t.searchSymbol === symbol,
    );
    const allowed = new Set(matchingTypes.map((t) => t.id));
    return {
      start,
      end: cursor,
      query,
      types: matchingTypes,
      candidates: notes
        .filter(
          (n) =>
            !n.deletedAt &&
            allowed.has(n.typeId) &&
            n.title?.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
        )
        .sort((a, b) => a.title!.localeCompare(b.title!))
        .slice(0, 5),
    };
  }
  return undefined;
}
