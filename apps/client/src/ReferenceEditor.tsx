import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { referenceSearch } from '@my-notes/shared/references';
import { TYPE_TASK } from '@my-notes/shared/local-notes';
import type { Note, NoteType } from '@my-notes/shared/notes';
import { ReferenceText } from './ReferenceText';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { PlainTextPlugin } from '@lexical/react/LexicalPlainTextPlugin';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_HIGH,
  HISTORY_PUSH_TAG,
  KEY_DOWN_COMMAND,
  RootNode,
} from 'lexical';
import { ReferenceDataContext, ReferenceNode } from './editor-reference';
import {
  editorSource,
  normalizeEditorReferences,
  selectSource,
  setEditorSource,
  sourceSelection,
} from './editor-source';
import { editorCaret } from './editor-caret';

type EditorProps = {
  text: string;
  format: Note['textFormat'];
  notes: Note[];
  types: NoteType[];
  onChange: (text: string) => void;
  disabled?: boolean;
  compact?: boolean;
  label?: string;
  placeholder?: string;
  onSubmit?: () => void;
  portalContainer?: HTMLElement | null;
};

export function ReferenceEditor(props: EditorProps) {
  return (
    <ReferenceDataContext.Provider value={{ notes: props.notes, types: props.types }}>
      <LexicalComposer
        initialConfig={{
          namespace: 'my-notes-source',
          nodes: [ReferenceNode],
          onError: (error) => {
            throw error;
          },
          editorState: () => setEditorSource(props.text, props.format),
        }}
      >
        <EditorInput {...props} />
      </LexicalComposer>
    </ReferenceDataContext.Provider>
  );
}

function EditorInput({
  text,
  format,
  notes,
  types,
  onChange,
  disabled = false,
  compact = false,
  label = 'Текст записи',
  placeholder,
  onSubmit,
  portalContainer,
}: EditorProps) {
  const [editor] = useLexicalComposerContext();
  const input = useRef<HTMLDivElement>(null);
  useEffect(() => editor.setEditable(!disabled), [editor, disabled]);
  const popup = useRef<HTMLDivElement>(null);
  const id = useId();
  const [cursor, setCursor] = useState<number | undefined>(0);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [composing, setComposing] = useState(false);
  const [selection, setSelection] = useState({ query: '', index: 0 });
  const search =
    !disabled && focused && !dismissed && !composing && cursor !== undefined
      ? referenceSearch(
          text,
          format,
          cursor,
          notes.filter(
            (note) => note.typeId !== TYPE_TASK || note.fieldValues['field-closed'] !== true,
          ),
          types,
        )
      : undefined;
  const onChangeRef = useRef(onChange);
  const emittedSource = useRef(text);
  useLayoutEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);
  useEffect(() => {
    const stopTransform = editor.registerNodeTransform(RootNode, () => {
      if (!editor.isComposing()) normalizeEditorReferences(format);
    });
    const stopUpdates = editor.registerUpdateListener(({ editorState }) => {
      const value = editorState.read(() => ({
        text: editorSource(),
        selection: sourceSelection(),
      }));
      setCursor(
        value.selection?.anchor === value.selection?.focus ? value.selection?.focus : undefined,
      );
      if (value.text !== emittedSource.current) {
        emittedSource.current = value.text;
        setDismissed(false);
        setSelection({ query: '', index: 0 });
        onChangeRef.current(value.text);
      }
    });
    editor.update(() => $getRoot().markDirty());
    return () => {
      stopUpdates();
      stopTransform();
    };
  }, [editor, format]);

  const queryKey = search ? `${search.start}:${text.slice(search.start, search.end)}` : '';
  const active =
    selection.query === queryKey
      ? Math.min(selection.index, Math.max(0, (search?.candidates.length ?? 0) - 1))
      : 0;
  const count = search?.candidates.length ?? 0;
  const open = !!search;

  useLayoutEffect(() => {
    if (!open || !input.current || !popup.current) return;
    const field = input.current,
      menu = popup.current;
    const position = () => {
      const caret = editorCaret(field);
      const fieldRect = field.getBoundingClientRect();
      const viewport = window.visualViewport;
      const viewportLeft = viewport?.offsetLeft ?? 0,
        viewportTop = viewport?.offsetTop ?? 0;
      const viewportWidth = viewport?.width ?? window.innerWidth,
        viewportHeight = viewport?.height ?? window.innerHeight;
      const width = Math.min(340, fieldRect.width, viewportWidth - 16);
      menu.style.width = `${width}px`;
      const below = viewportTop + viewportHeight - caret.bottom - 12;
      const above = caret.top - viewportTop - 12;
      const heightLimit = Math.max(44, Math.min(320, Math.max(below, above)));
      menu.style.maxHeight = `${heightLimit}px`;
      const height = menu.getBoundingClientRect().height;
      const top = below >= height || below >= above ? caret.bottom + 4 : caret.top - height - 4;
      menu.style.left = `${Math.max(viewportLeft + 8, Math.min(caret.left, viewportLeft + viewportWidth - width - 8))}px`;
      menu.style.top = `${Math.max(viewportTop + 8, Math.min(top, viewportTop + viewportHeight - height - 8))}px`;
      menu.style.visibility =
        caret.bottom >= fieldRect.top &&
        caret.top <= fieldRect.bottom &&
        caret.bottom >= viewportTop &&
        caret.top <= viewportTop + viewportHeight
          ? 'visible'
          : 'hidden';
    };
    position();
    window.addEventListener('scroll', position, true);
    window.addEventListener('resize', position);
    window.visualViewport?.addEventListener('resize', position);
    window.visualViewport?.addEventListener('scroll', position);
    const observer = new ResizeObserver(position);
    observer.observe(field);
    return () => {
      window.removeEventListener('scroll', position, true);
      window.removeEventListener('resize', position);
      window.visualViewport?.removeEventListener('resize', position);
      window.visualViewport?.removeEventListener('scroll', position);
      observer.disconnect();
    };
  }, [open, cursor, text, count, portalContainer]);

  function insert(targetId: string) {
    if (!search) return;
    editor.update(
      () => {
        selectSource(search.start, search.end);
        const range = $getSelection();
        if (!$isRangeSelection(range)) return;
        range.insertNodes([new ReferenceNode(targetId)]);
        selectSource(search.start + `[[${targetId}]]`.length);
      },
      { discrete: true, tag: HISTORY_PUSH_TAG },
    );
    setDismissed(true);
    input.current?.focus({ preventScroll: true });
  }

  const commands = useRef({ search, active, queryKey, composing, insert, onSubmit });
  useLayoutEffect(() => {
    commands.current = { search, active, queryKey, composing, insert, onSubmit };
  });
  useEffect(() => {
    return editor.registerCommand(
      KEY_DOWN_COMMAND,
      (event) => {
        const current = commands.current;
        if (current.composing || event.isComposing) return false;
        if (current.onSubmit && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          current.onSubmit();
          return true;
        }
        if (!current.search) return false;
        if (event.key === 'Escape') {
          event.preventDefault();
          setDismissed(true);
          return true;
        }
        const length = current.search.candidates.length;
        if (!length || !['ArrowDown', 'ArrowUp', 'Enter', 'Tab'].includes(event.key)) return false;
        event.preventDefault();
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          setSelection({
            query: current.queryKey,
            index: (current.active + (event.key === 'ArrowDown' ? 1 : length - 1)) % length,
          });
        } else current.insert(current.search.candidates[current.active].id);
        return true;
      },
      COMMAND_PRIORITY_HIGH,
    );
  }, [editor]);
  return (
    <>
      <div className="reference-editor-field">
        {!compact && <span id={`${id}-label`}>Текст</span>}
        <PlainTextPlugin
          ErrorBoundary={LexicalErrorBoundary}
          contentEditable={
            <ContentEditable
              ref={input}
              className="reference-editor-input"
              aria-label={label}
              aria-placeholder={placeholder ?? ''}
              placeholder={
                <div className="reference-editor-placeholder" aria-hidden="true">
                  {placeholder}
                </div>
              }
              aria-describedby={`${id}-help`}
              aria-autocomplete="list"
              aria-controls={open ? `${id}-list` : undefined}
              aria-activedescendant={open && count ? `${id}-option-${active}` : undefined}
              onFocus={() => {
                setFocused(true);
                setDismissed(false);
                setSelection({ query: '', index: 0 });
              }}
              onBlur={(event) => {
                if (
                  !(event.relatedTarget instanceof Node) ||
                  !popup.current?.contains(event.relatedTarget)
                )
                  setFocused(false);
              }}
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={() => setComposing(false)}
            />
          }
        />
        <HistoryPlugin />
      </div>
      <p className={compact ? 'sr-only' : 'hint'} id={`${id}-help`}>
        Для ссылки введите #, @ или символ типа и минимум две буквы. ↑↓ — выбор, Enter или Tab —
        вставка, Escape — закрыть.
      </p>
      {search &&
        createPortal(
          <div ref={popup} className="reference-search">
            {count ? (
              <ul id={`${id}-list`} aria-label="Варианты ссылок">
                {search.candidates.map((note, index) => (
                  <li key={note.id}>
                    <button
                      type="button"
                      id={`${id}-option-${index}`}
                      tabIndex={-1}
                      data-active={active === index}
                      data-target-id={note.id}
                      title={note.title}
                      onPointerDown={(event) => event.preventDefault()}
                      onPointerMove={() => setSelection({ query: queryKey, index })}
                      onClick={() => insert(note.id)}
                    >
                      <span className="reference-option-icon" aria-hidden="true">
                        {types.find((type) => type.id === note.typeId)?.icon}
                      </span>
                      <span className="reference-option-title">{note.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <output id={`${id}-list`}>Подходящих записей нет.</output>
            )}
          </div>,
          portalContainer ?? document.body,
        )}
      {!compact && (
        <div className="reference-preview" aria-label="Предпросмотр текста">
          <p className="hint">Предпросмотр ссылок · Разметка показана буквально</p>
          <ReferenceText text={text} format={format} notes={notes} types={types} />
        </div>
      )}
    </>
  );
}
