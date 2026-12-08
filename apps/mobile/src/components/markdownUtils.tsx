import React from 'react';
import { Text, TextStyle } from 'react-native';
import { MdStyles } from './MarkdownRendererStyles';

export const renderInline = (text: string, baseStyle: TextStyle, styles?: MdStyles): React.ReactNode => {
  const tokenRegex = /(\*\*.*?\*\*|\*.*?\*|`.*?`|\[.*?\]\(.*?\))/g;
  const parts = text.split(tokenRegex);

  return parts.map((part, index) => {
    if (!part) return null;
    if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
      return (
        <Text key={index} style={[baseStyle, styles?.bold]}>
          {part.slice(2, -2)}
        </Text>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length >= 2) {
      return (
        <Text key={index} style={[baseStyle, styles?.italic]}>
          {part.slice(1, -1)}
        </Text>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return (
        <Text key={index} style={styles?.inlineCode}>
          {part.slice(1, -1)}
        </Text>
      );
    }
    if (part.startsWith('[') && part.includes('](')) {
      const match = part.match(/\[(.*?)\]\((.*?)\)/);
      if (match) {
        return (
          <Text key={index} style={[baseStyle, styles?.link]}>
            {match[1]}
          </Text>
        );
      }
    }
    return (
      <Text key={index} style={baseStyle}>
        {part}
      </Text>
    );
  });
};
