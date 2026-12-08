/**
 * Converts Markdown agent output into clean, natural text suitable for TTS playback.
 */
export function markdownToSpeechText(markdown: string, maxChars = 1800): string {
  if (!markdown) return '';

  let cleaned = markdown
    // Avoid reading long fenced code blocks character-by-character aloud
    .replace(/```[\s\S]*?```/g, ' (bloque de codigo en pantalla) ')
    // Unwrap markdown links [label](url) -> label
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    // Strip inline code backticks and bold/italic markers
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    // Strip headings, blockquotes, horizontal rules, and list bullets
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*_]{3,})\s?/gm, '')
    .replace(/^\s*(?:[-*]|\d+\.)\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length > maxChars) {
    cleaned = `${cleaned.slice(0, maxChars - 3).trim()}...`;
  }
  return cleaned;
}

export function extractCodeBlock(rawBlock: string): { lang: string; code: string } {
  const firstNewline = rawBlock.indexOf('\n');
  if (firstNewline === -1) {
    return { lang: '', code: rawBlock.trim() };
  }
  const header = rawBlock.slice(0, firstNewline).trim();
  const looksLikeLang = /^[a-zA-Z0-9_+-]{1,20}$/.test(header);
  if (looksLikeLang) {
    return { lang: header, code: rawBlock.slice(firstNewline + 1).trim() };
  }
  return { lang: '', code: rawBlock.trim() };
}
