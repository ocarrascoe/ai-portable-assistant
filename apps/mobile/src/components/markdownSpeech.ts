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

/**
 * Produces a brief spoken synthesis (1-2 key sentences) instead of reading long agent walls of text.
 */
export function summarizeForSpeech(markdown: string, maxChars = 220): string {
  const plain = markdownToSpeechText(markdown, Math.max(maxChars * 3, 600));
  if (!plain) return '';
  if (plain.length <= maxChars) return plain;

  const sentences = plain
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length === 0) {
    return `${plain.slice(0, maxChars - 3).trim()}...`;
  }

  let acc = sentences[0];
  for (let i = 1; i < sentences.length && i < 2; i += 1) {
    const candidate = `${acc} ${sentences[i]}`;
    if (candidate.length <= maxChars) {
      acc = candidate;
    } else {
      break;
    }
  }

  if (acc.length > maxChars) {
    return `${acc.slice(0, maxChars - 3).trim()}...`;
  }
  return acc;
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
