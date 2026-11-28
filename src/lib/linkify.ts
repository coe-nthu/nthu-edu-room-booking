/**
 * Split plain text into text / link parts. Only http(s) URLs become links;
 * no HTML is ever interpreted, so this is safe for user-written content.
 */
export type LinkifyPart =
  | { type: "text"; value: string }
  | { type: "link"; value: string; href: string };

const URL_PATTERN = /https?:\/\/[^\s<>"'「」『』（）【】]+/gi;
// Punctuation that commonly sticks to the end of a URL in prose.
const TRAILING_PUNCTUATION = /[.,;:!?。，、；：！？)\]}）】」』…]+$/u;

function countChar(text: string, char: string) {
  return text.split(char).length - 1;
}

export function linkifyText(text: string): LinkifyPart[] {
  const parts: LinkifyPart[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index ?? 0;
    let url = match[0];
    let trailing = url.match(TRAILING_PUNCTUATION)?.[0] ?? "";
    // Keep a closing ")" that balances an "(" inside the URL, e.g.
    // https://en.wikipedia.org/wiki/Foo_(bar)
    while (trailing.startsWith(")") && countChar(url.slice(0, -trailing.length), "(") > countChar(url.slice(0, -trailing.length), ")")) {
      trailing = trailing.slice(1);
    }
    if (trailing) url = url.slice(0, -trailing.length);

    let href: string | null = null;
    try {
      const parsed = new URL(url);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        href = parsed.href;
      }
    } catch {
      href = null;
    }

    if (!href || url.length <= "https://".length) continue;

    if (start > lastIndex) {
      parts.push({ type: "text", value: text.slice(lastIndex, start) });
    }
    parts.push({ type: "link", value: url, href });
    lastIndex = start + url.length;
  }

  if (lastIndex < text.length) {
    parts.push({ type: "text", value: text.slice(lastIndex) });
  }

  return parts;
}
