import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createEditor, $createParagraphNode, $createTextNode, $getRoot } from 'lexical';
import { ReferenceDataContext, ReferenceNode } from '../src/editor-reference.tsx';
import type { Note, NoteType } from '@my-notes/shared/notes';
import {
  editorSource,
  normalizeEditorReferences,
  selectSource,
  setEditorSource,
  sourceSelection,
} from '../src/editor-source.ts';

const editor = () =>
  createEditor({
    nodes: [ReferenceNode],
    onError: (error) => {
      throw error;
    },
  });

test('editable links round-trip stable IDs, exact Unicode source, escapes and trailing newlines', () => {
  const instance = editor();
  const source = '😀 До [[target-1]] и [[missing]]\n\\[[literal]]\n\n';
  instance.update(() => setEditorSource(source, 'plain'), { discrete: true });
  instance.getEditorState().read(() => {
    assert.equal(editorSource(), source);
    assert.deepEqual(
      $getRoot()
        .getFirstChildOrThrow()
        .getChildren()
        .filter((node) => node instanceof ReferenceNode)
        .map((node) => node.getTextContent()),
      ['[[target-1]]', '[[missing]]'],
    );
  });
  const restored = instance.parseEditorState(JSON.stringify(instance.getEditorState()));
  restored.read(() => assert.equal(editorSource(), source));
});

test('converting typed markers preserves forward/reverse selections before and after links', () => {
  const instance = editor();
  const source = 'До [[target]] после';
  for (const [anchor, focus] of [
    [3, 3],
    [13, 13],
    [source.length, 0],
    [0, source.length],
  ]) {
    instance.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode(source)));
        selectSource(anchor, focus);
        normalizeEditorReferences('plain');
        assert.equal(editorSource(), source);
        assert.deepEqual(sourceSelection(), { anchor, focus });
      },
      { discrete: true },
    );
  }
});

test('format/code changes convert links back to literal source without losing selection or text', () => {
  const instance = editor();
  const source = '`[[code]]`\n<code>[[html-code]]</code> [[real]]';
  instance.update(
    () => {
      setEditorSource(source, 'plain');
      selectSource(source.length);
      normalizeEditorReferences('markdown');
      assert.equal(editorSource(), source);
      assert.equal(sourceSelection()?.focus, source.length);
      assert.deepEqual(
        $getRoot()
          .getFirstChildOrThrow()
          .getChildren()
          .filter((node) => node instanceof ReferenceNode)
          .map((node) => node.getTextContent()),
        ['[[real]]'],
      );
      normalizeEditorReferences('plain');
      assert.equal(editorSource(), source);
      assert.equal(
        $getRoot()
          .getFirstChildOrThrow()
          .getChildren()
          .filter((node) => node instanceof ReferenceNode).length,
        3,
      );
    },
    { discrete: true },
  );
});

test('reference labels stay visible and accessible without becoming IME surrounding text', () => {
  const instance = editor();
  instance.update(() => setEditorSource('[[target]]', 'plain'), { discrete: true });
  instance.getEditorState().read(() => {
    const reference = $getRoot().getFirstChildOrThrow().getFirstChildOrThrow() as ReferenceNode;
    for (const available of [true, false]) {
      const markup = renderToStaticMarkup(
        createElement(
          ReferenceDataContext.Provider,
          {
            value: {
              notes: available
                ? [{ id: 'target', typeId: 'person', title: 'Иван Петров' } as Note]
                : [],
              types: [{ id: 'person', icon: '👤', referenceable: true } as NoteType],
            },
          },
          reference.decorate(),
        ),
      );
      assert.equal(markup.replace(/<[^>]*>/g, ''), '', 'IME must not see the displayed label');
      assert.match(markup, /data-reference-label="[^"]+"/);
      assert.match(
        markup,
        available ? /aria-label="Иван Петров"/ : /aria-label="Недоступная запись"/,
      );
      if (available) assert.match(markup, /href="#note-target"/);
      assert.equal(reference.getTextContent(), '[[target]]');
    }
  });
});
