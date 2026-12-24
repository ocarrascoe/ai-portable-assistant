import { describe, expect, it } from 'vitest';
import { markdownToSpeechText, summarizeForSpeech } from '../src/components/markdownSpeech';

describe('markdownSpeech', () => {
  it('strips markdown formatting and fenced code blocks', () => {
    const input = '## Estado\nListo con **tests** y `cargo clippy`.\n```rust\nfn main() {}\n```';
    const out = markdownToSpeechText(input);
    expect(out).not.toContain('**');
    expect(out).not.toContain('`');
    expect(out).toContain('bloque de codigo en pantalla');
  });

  it('produces a concise synthesis keeping only first key sentences', () => {
    const long =
      'Compilacion terminada con exito. Todos los tests pasaron en verde. ' +
      'Ademas se revisaron quince archivos auxiliares y se actualizaron notas internas de auditoria y documentacion detallada para referencia futura.';
    const brief = summarizeForSpeech(long, 120);
    expect(brief.length).toBeLessThanOrEqual(120);
    expect(brief).toContain('Compilacion terminada con exito.');
    expect(brief).not.toContain('referencia futura');
  });
});
