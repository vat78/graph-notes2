import {
  $createLineBreakNode,
  $createParagraphNode,
  $createRangeSelection,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  type LexicalNode,
  type PointType,
} from 'lexical';
import { parseReferences } from '@my-notes/shared/references';
import type { Note } from '@my-notes/shared/notes';
import { ReferenceNode } from './editor-reference';

// The editor uses one paragraph and explicit line breaks, preserving the stored
// source exactly, including trailing newlines and escaped markers.
export function editorSource(node: LexicalNode = $getRoot()): string {
  if (!$isElementNode(node)) return node.getTextContent();
  const separator = node.getType() === 'root' ? '\n' : '';
  return node
    .getChildren()
    .map((child) => editorSource(child))
    .join(separator);
}

function offsetOf(point: PointType): number {
  let offset = 0;
  let found = false;
  const visit = (node: LexicalNode) => {
    if (found) return;
    if (node.getKey() === point.key) {
      offset +=
        point.type === 'text'
          ? point.offset
          : $isElementNode(node)
            ? node
                .getChildren()
                .slice(0, point.offset)
                .reduce((sum, child) => sum + editorSource(child).length, 0) +
              (node.getType() === 'root' ? Math.max(0, point.offset - 1) : 0)
            : 0;
      found = true;
    } else if ($isElementNode(node)) {
      node.getChildren().forEach((child, index) => {
        if (!found && node.getType() === 'root' && index > 0) offset++;
        visit(child);
      });
    } else offset += editorSource(node).length;
  };
  visit($getRoot());
  return offset;
}

export function sourceSelection() {
  const selection = $getSelection();
  return $isRangeSelection(selection)
    ? { anchor: offsetOf(selection.anchor), focus: offsetOf(selection.focus) }
    : undefined;
}

export function selectSource(anchor: number, focus = anchor) {
  const paragraph = $getRoot().getFirstChild();
  if (!$isElementNode(paragraph)) return;
  const children = paragraph.getChildren();
  const point = (offset: number) => {
    let consumed = 0;
    for (let index = 0; index < children.length; index++) {
      const child = children[index],
        length = editorSource(child).length;
      if ($isTextNode(child) && offset >= consumed && offset <= consumed + length) {
        return { key: child.getKey(), offset: offset - consumed, type: 'text' as const };
      }
      if (offset <= consumed)
        return { key: paragraph.getKey(), offset: index, type: 'element' as const };
      if (offset < consumed + length)
        return {
          key: paragraph.getKey(),
          offset: index + (offset - consumed >= length / 2 ? 1 : 0),
          type: 'element' as const,
        };
      consumed += length;
    }
    return { key: paragraph.getKey(), offset: children.length, type: 'element' as const };
  };
  const a = point(anchor),
    f = point(focus),
    selection = $createRangeSelection();
  selection.anchor.set(a.key, a.offset, a.type);
  selection.focus.set(f.key, f.offset, f.type);
  $setSelection(selection);
}

export function setEditorSource(source: string, format: Note['textFormat']) {
  const paragraph = $createParagraphNode();
  for (const part of parseReferences(source, format)) {
    if (part.kind === 'reference') paragraph.append(new ReferenceNode(part.targetId));
    else
      source
        .slice(part.start, part.end)
        .split('\n')
        .forEach((line, index) => {
          if (index) paragraph.append($createLineBreakNode());
          if (line) paragraph.append($createTextNode(line));
        });
  }
  $getRoot().clear().append(paragraph);
}

export function normalizeEditorReferences(format: Note['textFormat']) {
  const root = $getRoot(),
    source = editorSource(root);
  const selection = sourceSelection();
  if (root.getChildrenSize() !== 1) {
    setEditorSource(source, format);
    if (selection) selectSource(selection.anchor, selection.focus);
    return;
  }
  const expected = parseReferences(source, format).filter((part) => part.kind === 'reference');
  let offset = 0,
    changed = false;
  const leaves = (node: LexicalNode): LexicalNode[] =>
    $isElementNode(node) ? node.getChildren().flatMap(leaves) : [node];
  // Preserve untouched text nodes and their DOM/caret identity. Rebuilding the
  // entire root during native input can race the browser's pending input event.
  for (const node of leaves(root)) {
    const length = editorSource(node).length;
    if (
      node instanceof ReferenceNode &&
      !expected.some(
        (ref) =>
          ref.start === offset &&
          ref.end === offset + length &&
          ref.targetId === node.getLatest().__targetId,
      )
    ) {
      node.replace($createTextNode(node.getTextContent()));
      changed = true;
    }
    offset += length;
  }
  offset = 0;
  for (const node of leaves(root)) {
    const length = editorSource(node).length,
      start = offset;
    offset += length;
    if (!$isTextNode(node)) continue;
    const matches = expected
      .filter((ref) => ref.start >= start && ref.end <= start + length)
      .reverse();
    for (const ref of matches) {
      const localStart = ref.start - start,
        localEnd = ref.end - start;
      const pieces = node.splitText(localStart, localEnd);
      const marker = pieces[localStart === 0 ? 0 : 1];
      marker.replace(new ReferenceNode(ref.targetId));
      changed = true;
    }
  }
  if (changed && selection) selectSource(selection.anchor, selection.focus);
}
