import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type { Note } from '@my-notes/shared/notes';
import { parentOptions } from './parent-options';

export function ParentSelect({
  notes,
  typeId,
  value,
  onChange,
  excludeId,
  disabled = false,
  label = 'Родитель',
  rootLabel = 'Корень (без родителя)',
  placeholder = 'Поиск по названию…',
  portalContainer,
}: {
  notes: Note[];
  typeId: string;
  value: string | null;
  onChange: (parentId: string | null) => void;
  excludeId?: string;
  disabled?: boolean;
  label?: string;
  rootLabel?: string;
  placeholder?: string;
  portalContainer?: HTMLElement | null;
}) {
  const inputId = useId();
  const listId = `${inputId}-list`;
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [selection, setSelection] = useState({ query: '', index: 0 });
  if (disabled && query !== null) setQuery(null);
  const open = query !== null && !disabled;

  const options = useMemo(
    () => parentOptions(notes, typeId, excludeId, query ?? ''),
    [notes, typeId, excludeId, query],
  );
  const items = useMemo(
    () => [
      { id: null as string | null, title: rootLabel, path: '', depth: 0 },
      ...options.map((option) => ({ ...option, id: option.id as string | null })),
    ],
    [options, rootLabel],
  );
  const count = items.length;
  const queryKey = query ?? '';
  const active = selection.query === queryKey ? Math.min(selection.index, count - 1) : 0;

  const selectedNote = value ? notes.find((note) => note.id === value) : undefined;
  const selectedOption = value ? options.find((option) => option.id === value) : undefined;
  const closedText =
    value === null ? '' : (selectedNote?.title ?? selectedOption?.title ?? 'Недоступный родитель');
  const closedTitle =
    value === null
      ? rootLabel
      : selectedOption
        ? selectedOption.path
        : selectedNote
          ? `${selectedNote.title ?? 'Без названия'} (родитель недоступен для выбора)`
          : 'Родительская запись недоступна';

  useLayoutEffect(() => {
    if (!open || !inputRef.current || !popupRef.current) return;
    const field = inputRef.current;
    const menu = popupRef.current;
    const position = () => {
      const fieldRect = field.getBoundingClientRect();
      const viewport = window.visualViewport;
      const viewportLeft = viewport?.offsetLeft ?? 0;
      const viewportTop = viewport?.offsetTop ?? 0;
      const viewportWidth = viewport?.width ?? window.innerWidth;
      const viewportHeight = viewport?.height ?? window.innerHeight;
      const width = Math.min(420, Math.max(fieldRect.width, 240), viewportWidth - 16);
      menu.style.width = `${width}px`;
      const below = viewportTop + viewportHeight - fieldRect.bottom - 12;
      const above = fieldRect.top - viewportTop - 12;
      const heightLimit = Math.max(44, Math.min(320, Math.max(below, above)));
      menu.style.maxHeight = `${heightLimit}px`;
      const height = menu.getBoundingClientRect().height;
      const top =
        below >= height || below >= above ? fieldRect.bottom + 4 : fieldRect.top - height - 4;
      menu.style.left = `${Math.max(viewportLeft + 8, Math.min(fieldRect.left, viewportLeft + viewportWidth - width - 8))}px`;
      menu.style.top = `${Math.max(viewportTop + 8, Math.min(top, viewportTop + viewportHeight - height - 8))}px`;
      menu.style.visibility =
        fieldRect.bottom >= viewportTop && fieldRect.top <= viewportTop + viewportHeight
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
  }, [open, count, portalContainer]);

  useEffect(() => {
    const menu = popupRef.current;
    const option = menu?.querySelector<HTMLElement>('[data-active="true"]');
    if (!menu || !option) return;
    const menuRect = menu.getBoundingClientRect();
    const optionRect = option.getBoundingClientRect();
    if (optionRect.top < menuRect.top) menu.scrollTop -= menuRect.top - optionRect.top;
    else if (optionRect.bottom > menuRect.bottom)
      menu.scrollTop += optionRect.bottom - menuRect.bottom;
  }, [active, open, queryKey]);

  function openList() {
    if (disabled || query !== null) return;
    const index = items.findIndex((item) => item.id === value);
    setQuery('');
    setSelection({ query: '', index: Math.max(0, index) });
  }

  function choose(index: number) {
    const item = items[index];
    if (!item) return;
    onChange(item.id);
    setQuery(null);
    inputRef.current?.focus({ preventScroll: true });
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (disabled) return;
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter') {
        event.preventDefault();
        openList();
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setQuery(null);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!count) return;
      setSelection({
        query,
        index: (active + (event.key === 'ArrowDown' ? 1 : count - 1)) % count,
      });
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      choose(active);
    }
  }

  function onBlur(event: FocusEvent<HTMLInputElement>) {
    const next = event.relatedTarget;
    if (
      next instanceof Node &&
      (rootRef.current?.contains(next) || popupRef.current?.contains(next))
    )
      return;
    setQuery(null);
  }

  return (
    <div className="parent-select" ref={rootRef}>
      <label htmlFor={inputId}>{label}</label>
      <input
        ref={inputRef}
        id={inputId}
        role="combobox"
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && count ? `${inputId}-option-${active}` : undefined}
        autoComplete="off"
        disabled={disabled}
        value={open ? query : closedText}
        placeholder={open ? placeholder : value === null ? rootLabel : undefined}
        title={open ? undefined : closedTitle}
        onFocus={openList}
        onClick={openList}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
      />
      {open &&
        createPortal(
          <div ref={popupRef} className="reference-search parent-select-popup">
            <ul id={listId} aria-label={label}>
              {items.map((item, index) => (
                <li key={item.id ?? 'root'}>
                  <button
                    type="button"
                    id={`${inputId}-option-${index}`}
                    data-selected={item.id === value}
                    tabIndex={-1}
                    data-active={active === index}
                    title={item.path || item.title}
                    onPointerDown={(event) => event.preventDefault()}
                    onPointerMove={() => setSelection({ query, index })}
                    onClick={() => choose(index)}
                  >
                    <span className="parent-select-option-text">
                      <span className="reference-option-title">{item.title}</span>
                      {item.depth > 0 && (
                        <span className="parent-select-option-path">{item.path}</span>
                      )}
                    </span>
                    {item.id === value && (
                      <span className="parent-select-option-check" aria-hidden="true">
                        ✓
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </div>,
          portalContainer ?? document.body,
        )}
    </div>
  );
}
