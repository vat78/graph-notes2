export function editorCaret(input: HTMLElement) {
  const selection = window.getSelection();
  if (selection?.rangeCount && input.contains(selection.anchorNode)) {
    const range = selection.getRangeAt(0).cloneRange();
    range.collapse(false);
    const rect = range.getClientRects()[0];
    if (rect?.height) return { left: rect.left, top: rect.top, bottom: rect.bottom };
    const container = range.startContainer,
      offset = range.startOffset;
    if (container.nodeType === Node.TEXT_NODE && offset > 0) {
      range.setStart(container, offset - 1);
      const previous = [...range.getClientRects()].at(-1);
      if (previous) return { left: previous.right, top: previous.top, bottom: previous.bottom };
    } else if (container instanceof Element) {
      const previous = container.childNodes[offset - 1];
      if (previous instanceof Element) {
        const rect = [...previous.getClientRects()].at(-1);
        if (rect) return { left: rect.right, top: rect.top, bottom: rect.bottom };
      }
    }
  }
  const rect = input.getBoundingClientRect(),
    style = getComputedStyle(input);
  const top = rect.top + parseFloat(style.paddingTop) + parseFloat(style.borderTopWidth);
  return {
    left: rect.left + parseFloat(style.paddingLeft),
    top,
    bottom: top + parseFloat(style.lineHeight),
  };
}
