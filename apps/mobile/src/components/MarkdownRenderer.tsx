import React from 'react';
import { Text, View } from 'react-native';
import { MarkdownCodeBlock } from './MarkdownCodeBlock';
import { extractCodeBlock } from './markdownSpeech';
import { createMdStyles } from './MarkdownRendererStyles';
import { renderInline } from './markdownUtils';
import { useThemedStyles } from '../theme/useAppTheme';

interface Props {
  content: string;
}

export const MarkdownRenderer: React.FC<Props> = ({ content }) => {
  const { styles } = useThemedStyles(createMdStyles);
  if (!content) return null;

  const codeBlockRegex = /```([\s\S]*?)```/g;
  const elements: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const processTextBlocks = (text: string, keyPrefix: string) => {
    const lines = text.split('\n');
    let currentParagraph: string[] = [];

    const flushParagraph = (key: string) => {
      if (currentParagraph.length === 0) return;
      const pText = currentParagraph.join(' ').trim();
      if (pText) {
        elements.push(
          <Text key={key} style={styles.p} selectable>
            {renderInline(pText, styles.p, styles)}
          </Text>
        );
      }
      currentParagraph = [];
    };

    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      const lineKey = `${keyPrefix}-${idx}`;

      if (!trimmed) {
        flushParagraph(`${lineKey}-flush`);
      } else if (trimmed === '---' || trimmed === '***') {
        flushParagraph(`${lineKey}-flush-hr`);
        elements.push(<View key={lineKey} style={styles.hr} />);
      } else if (trimmed.startsWith('### ')) {
        flushParagraph(`${lineKey}-flush-h3`);
        elements.push(
          <Text key={lineKey} style={styles.h3} selectable>
            {renderInline(trimmed.slice(4), styles.h3, styles)}
          </Text>
        );
      } else if (trimmed.startsWith('## ')) {
        flushParagraph(`${lineKey}-flush-h2`);
        elements.push(
          <Text key={lineKey} style={styles.h2} selectable>
            {renderInline(trimmed.slice(3), styles.h2, styles)}
          </Text>
        );
      } else if (trimmed.startsWith('# ')) {
        flushParagraph(`${lineKey}-flush-h1`);
        elements.push(
          <Text key={lineKey} style={styles.h1} selectable>
            {renderInline(trimmed.slice(2), styles.h1, styles)}
          </Text>
        );
      } else if (trimmed.startsWith('> ')) {
        flushParagraph(`${lineKey}-flush-bq`);
        elements.push(
          <View key={lineKey} style={styles.blockquote}>
            <Text style={styles.blockquoteText} selectable>{renderInline(trimmed.slice(2), styles.blockquoteText, styles)}</Text>
          </View>
        );
      } else if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
        flushParagraph(`${lineKey}-flush-li`);
        elements.push(
          <View key={lineKey} style={styles.listItem}>
            <Text style={styles.bullet}>•</Text>
            <Text style={styles.listText} selectable>{renderInline(trimmed.slice(2), styles.listText, styles)}</Text>
          </View>
        );
      } else if (/^\d+\.\s/.test(trimmed)) {
        flushParagraph(`${lineKey}-flush-num`);
        const numMatch = trimmed.match(/^(\d+\.)\s(.*)$/);
        elements.push(
          <View key={lineKey} style={styles.listItem}>
            <Text style={styles.bullet}>{numMatch?.[1] || '•'}</Text>
            <Text style={styles.listText} selectable>{renderInline(numMatch?.[2] || trimmed, styles.listText, styles)}</Text>
          </View>
        );
      } else {
        currentParagraph.push(trimmed);
      }
    });

    flushParagraph(`${keyPrefix}-flush-end`);
  };

  while ((match = codeBlockRegex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      processTextBlocks(content.slice(lastIndex, match.index), `txt-${lastIndex}`);
    }
    const { lang, code } = extractCodeBlock(match[1]);
    elements.push(<MarkdownCodeBlock key={`code-${match.index}`} code={code} lang={lang} />);
    lastIndex = codeBlockRegex.lastIndex;
  }

  if (lastIndex < content.length) {
    processTextBlocks(content.slice(lastIndex), `txt-${lastIndex}`);
  }

  return <View style={styles.container}>{elements}</View>;
};
