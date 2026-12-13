export function httpLinks(text: string) {
  const links: { start: number; end: number; url: string }[] = [];
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'`]+/gi)) {
    if (match.index > 0 && /[\p{L}\p{N}_]/u.test(text[match.index - 1])) continue;
    let url = match[0];
    // Sentence punctuation and surrounding brackets are not part of the URL.
    // Balanced brackets within paths (e.g. Wikipedia titles) are preserved.
    while (url) {
      const last = url.at(-1)!;
      const opening = { ')': '(', ']': '[', '}': '{' }[last];
      if (
        /[.,!?;:…。，！？；：»”]/u.test(last) ||
        (opening && url.split(last).length > url.split(opening).length)
      )
        url = url.slice(0, -1);
      else break;
    }
    try {
      const parsed = new URL(url);
      if (!parsed.hostname) continue;
      links.push({ start: match.index, end: match.index + url.length, url });
    } catch {
      // Incomplete or invalid addresses remain ordinary text.
    }
  }
  return links;
}
