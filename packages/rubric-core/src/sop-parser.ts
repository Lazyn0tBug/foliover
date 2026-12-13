const ANCHOR_REGEX = /<!--\s*item:([a-z0-9_]+)\s*-->/g;

export function parseSopAnchors(sopMarkdown: string): Record<string, string> {
  if (!sopMarkdown) {
    return {};
  }

  const matches: Array<{ itemId: string; start: number; end: number }> = [];
  let match: RegExpExecArray | null;
  ANCHOR_REGEX.lastIndex = 0;
  while ((match = ANCHOR_REGEX.exec(sopMarkdown)) !== null) {
    matches.push({
      itemId: match[1],
      start: match.index,
      end: match.index + match[0].length,
    });
  }

  const result: Record<string, string> = {};
  for (let i = 0; i < matches.length; i++) {
    const curr = matches[i];
    const nextStart = i + 1 < matches.length ? matches[i + 1].start : sopMarkdown.length;
    result[curr.itemId] = sopMarkdown.slice(curr.end, nextStart).trim();
  }
  return result;
}

export function upsertSopAnchor(
  sopMarkdown: string,
  itemId: string,
  markdownContent: string,
): string {
  const sections = parseSopAnchors(sopMarkdown);
  const cleaned = markdownContent.trim();
  if (sections[itemId] !== undefined) {
    sections[itemId] = cleaned;
    return Object.entries(sections)
      .map(([id, body]) => `<!-- item:${id} -->\n${body}`)
      .join('\n\n');
  }
  const base = sopMarkdown.trim();
  const block = `<!-- item:${itemId} -->\n${cleaned}`;
  return base ? `${base}\n\n${block}` : block;
}

export function removeSopAnchor(sopMarkdown: string, itemId: string): string {
  const sections = parseSopAnchors(sopMarkdown);
  if (!(itemId in sections)) {
    return sopMarkdown;
  }
  delete sections[itemId];
  return Object.entries(sections)
    .map(([id, body]) => `<!-- item:${id} -->\n${body}`)
    .join('\n\n');
}
