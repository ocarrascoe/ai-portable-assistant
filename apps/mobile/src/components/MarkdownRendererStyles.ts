import { Platform } from 'react-native';
import { AppTheme } from '../theme/themes';

const MONO_FONT = Platform.OS === 'ios' ? 'Menlo' : 'monospace';

export const createMdStyles = (t: AppTheme) => ({
  container: { gap: 8 },
  p: { fontSize: 14, lineHeight: 22, color: t.colors.textPrimary },
  h1: { fontSize: 17, fontWeight: '700' as const, color: t.colors.textPrimary, letterSpacing: -0.3, marginTop: 10, marginBottom: 4 },
  h2: { fontSize: 15, fontWeight: '700' as const, color: t.colors.textPrimary, letterSpacing: -0.2, marginTop: 8, marginBottom: 3 },
  h3: { fontSize: 14, fontWeight: '600' as const, color: t.colors.accentPrimary, marginTop: 6, marginBottom: 2 },
  listItem: { flexDirection: 'row' as const, alignItems: 'flex-start' as const, gap: 8, paddingLeft: 2 },
  bullet: { color: t.colors.accentPrimary, fontSize: 14, lineHeight: 22, fontWeight: '700' as const },
  listText: { flex: 1, fontSize: 14, lineHeight: 22, color: t.colors.textPrimary },
  blockquote: {
    borderLeftWidth: 3, borderLeftColor: t.colors.accentPrimary, paddingLeft: 12, paddingVertical: 6,
    backgroundColor: t.colors.accentPrimarySoft, borderRadius: 6,
  },
  blockquoteText: { fontSize: 13, lineHeight: 19, color: t.colors.textSecondary, fontStyle: 'italic' as const },
  hr: { height: 1, backgroundColor: t.colors.borderSubtle, marginVertical: 8 },
  codeBlock: {
    backgroundColor: t.colors.bgSheet, borderWidth: 1, borderColor: t.colors.borderStrong,
    borderRadius: 10, padding: 12, marginVertical: 6,
  },
  codeBlockText: { fontFamily: MONO_FONT, fontSize: 12, lineHeight: 18, color: t.colors.accentPrimary },
  bold: { fontWeight: '700' as const, color: t.colors.textPrimary },
  italic: { fontStyle: 'italic' as const },
  link: { color: t.colors.accentPrimary, textDecorationLine: 'underline' as const },
  inlineCode: {
    fontFamily: MONO_FONT, fontSize: 12, color: t.colors.accentPrimary,
    backgroundColor: t.colors.accentPrimarySoft, paddingHorizontal: 5, paddingVertical: 1.5, borderRadius: 5,
  },
  codeLangBadge: {
    alignSelf: 'flex-start' as const, backgroundColor: t.colors.bgElevated,
    paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4,
  },
  codeLangText: {
    fontFamily: MONO_FONT, fontSize: 10, color: t.colors.textSecondary,
    textTransform: 'uppercase' as const, fontWeight: '600' as const,
  },
  codeHeader: {
    flexDirection: 'row' as const, justifyContent: 'space-between' as const, alignItems: 'center' as const, marginBottom: 8, gap: 8,
  },
  codeActions: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6 },
  codeActionBtn: {
    flexDirection: 'row' as const, alignItems: 'center' as const, gap: 4,
    paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6,
    backgroundColor: t.colors.bgElevated, borderWidth: 1, borderColor: t.colors.borderSubtle,
  },
  codeActionBtnActive: {
    backgroundColor: t.colors.accentPrimarySoft, borderColor: t.colors.accentPrimaryBorder,
  },
  codeActionText: { fontSize: 10.5, color: t.colors.textSecondary, fontWeight: '600' as const },
  codeActionTextActive: { color: t.colors.accentPrimary },
});

export type MdStyles = ReturnType<typeof createMdStyles>;
