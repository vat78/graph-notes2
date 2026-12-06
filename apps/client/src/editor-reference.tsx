import { createContext, useContext, type ReactElement } from 'react';
import { DecoratorNode, type NodeKey, type SerializedLexicalNode } from 'lexical';
import { referenceTarget } from '@my-notes/shared/references';
import type { Note, NoteType } from '@my-notes/shared/notes';

export const ReferenceDataContext = createContext<{ notes: Note[]; types: NoteType[] }>({
  notes: [],
  types: [],
});

function EditorReference({ targetId }: { targetId: string }) {
  const { notes, types } = useContext(ReferenceDataContext);
  const target = referenceTarget(targetId, notes, types);
  return target ? (
    <a className="note-reference" href={`#note-${targetId}`} title={targetId}>
      <span aria-hidden="true">{types.find((type) => type.id === target.typeId)?.icon}</span>
      {'\u00a0'}
      {target.title}
    </a>
  ) : (
    <span className="broken-reference" title={targetId}>
      [Недоступная запись]
    </span>
  );
}

type SerializedReference = SerializedLexicalNode & { targetId: string };

// An inline atom keeps the label outside the editable text while its source and
// clipboard representation remain the stable ID. Lexical owns caret/history.
export class ReferenceNode extends DecoratorNode<ReactElement> {
  __targetId: string;
  constructor(targetId: string, key?: NodeKey) {
    super(key);
    this.__targetId = targetId;
  }
  static getType() {
    return 'note-reference';
  }
  static clone(node: ReferenceNode) {
    return new ReferenceNode(node.__targetId, node.__key);
  }
  static importJSON(value: SerializedReference) {
    return new ReferenceNode(value.targetId);
  }
  exportJSON(): SerializedReference {
    return {
      ...super.exportJSON(),
      type: 'note-reference',
      version: 1,
      targetId: this.getLatest().__targetId,
    };
  }
  createDOM() {
    const element = document.createElement('span');
    element.className = 'editor-reference';
    element.contentEditable = 'false';
    return element;
  }
  updateDOM() {
    return false;
  }
  exportDOM() {
    const element = document.createElement('span');
    element.textContent = this.getTextContent();
    return { element };
  }
  isInline() {
    return true;
  }
  isKeyboardSelectable() {
    return false;
  }
  getTextContent() {
    return `[[${this.getLatest().__targetId}]]`;
  }
  decorate() {
    return <EditorReference targetId={this.getLatest().__targetId} />;
  }
}
