import AipaCore
import SwiftUI

/// Native, theme-aware Markdown renderer for chat bubbles.
/// Parses block-level structures (headings, code fences, blockquotes, lists, rules)
/// and delegates inline emphasis/links/code to `AttributedString(markdown:)`.
struct MarkdownMessageView: View {
    let markdown: String
    let isUser: Bool
    let palette: AipaPalette

    private var blocks: [MarkdownBlock] {
        MarkdownBlockParser.parse(markdown)
    }

    private var primaryColor: Color {
        isUser ? .black : palette.textPrimary
    }

    private var secondaryColor: Color {
        isUser ? .black.opacity(0.75) : palette.textSecondary
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            ForEach(blocks) { block in
                switch block.kind {
                case .heading(let level, let text):
                    inlineText(text)
                        .font(headingFont(level))
                        .foregroundStyle(isUser ? .black : palette.textPrimary)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, level <= 2 ? 4 : 2)

                case .paragraph(let text):
                    inlineText(text)
                        .font(.subheadline)
                        .foregroundStyle(primaryColor)
                        .fixedSize(horizontal: false, vertical: true)

                case .bullet(let text):
                    HStack(alignment: .top, spacing: 7) {
                        Circle()
                            .fill(isUser ? .black.opacity(0.7) : palette.accentPrimary)
                            .frame(width: 5, height: 5)
                            .padding(.top, 7)
                        inlineText(text)
                            .font(.subheadline)
                            .foregroundStyle(primaryColor)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }

                case .numbered(let number, let text):
                    HStack(alignment: .top, spacing: 6) {
                        Text("\(number).")
                            .font(.subheadline.monospacedDigit().weight(.semibold))
                            .foregroundStyle(isUser ? .black.opacity(0.8) : palette.accentPrimary)
                        inlineText(text)
                            .font(.subheadline)
                            .foregroundStyle(primaryColor)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }

                case .quote(let text):
                    HStack(spacing: 0) {
                        RoundedRectangle(cornerRadius: 2)
                            .fill(isUser ? .black.opacity(0.45) : palette.accentPrimary.opacity(0.85))
                            .frame(width: 3)
                        inlineText(text)
                            .font(.subheadline.italic())
                            .foregroundStyle(secondaryColor)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .background(
                        (isUser ? Color.black.opacity(0.08) : palette.elevated.opacity(0.72)),
                        in: .rect(cornerRadius: 8)
                    )

                case .codeBlock(let language, let code):
                    codeBlockView(language: language, code: code)

                case .divider:
                    Divider()
                        .overlay(isUser ? Color.black.opacity(0.2) : palette.border)
                        .padding(.vertical, 2)
                }
            }
        }
        .textSelection(.enabled)
        .fixedSize(horizontal: false, vertical: true)
    }

    private func headingFont(_ level: Int) -> Font {
        switch level {
        case 1: return .title3.bold()
        case 2: return .headline.bold()
        default: return .subheadline.bold()
        }
    }

    private func inlineText(_ raw: String) -> Text {
        let options = AttributedString.MarkdownParsingOptions(
            interpretedSyntax: .inlineOnlyPreservingWhitespace,
            failurePolicy: .returnPartiallyParsedIfPossible
        )
        if var attributed = try? AttributedString(markdown: raw, options: options) {
            for run in attributed.runs {
                if run.inlinePresentationIntent?.contains(.code) == true {
                    attributed[run.range].font = .system(.footnote, design: .monospaced)
                    attributed[run.range].backgroundColor = isUser
                        ? Color.black.opacity(0.12)
                        : palette.elevated
                    attributed[run.range].foregroundColor = isUser
                        ? .black
                        : palette.accentPrimary
                }
                if run.link != nil {
                    attributed[run.range].foregroundColor = isUser
                        ? .black
                        : palette.accentPrimary
                }
            }
            return Text(attributed)
        }
        return Text(raw)
    }

    private func codeBlockView(language: String, code: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(language.isEmpty ? "codigo" : language)
                    .font(.caption2.monospaced().weight(.semibold))
                    .foregroundStyle(isUser ? .black.opacity(0.7) : palette.textSecondary)
                Spacer()
                ClipboardButton(label: "Copiar", value: code, palette: palette)
            }
            ScrollView(.horizontal) {
                Text(code)
                    .font(.caption.monospaced())
                    .foregroundStyle(isUser ? .black : palette.textPrimary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollIndicators(.hidden)
        }
        .padding(10)
        .background(isUser ? Color.black.opacity(0.08) : palette.background, in: .rect(cornerRadius: 10))
        .overlay(
            RoundedRectangle(cornerRadius: 10)
                .stroke(isUser ? Color.black.opacity(0.18) : palette.border, lineWidth: 1)
        )
    }
}

private struct MarkdownBlock: Identifiable {
    let id: Int
    let kind: Kind

    enum Kind {
        case heading(Int, String)
        case paragraph(String)
        case bullet(String)
        case numbered(String, String)
        case quote(String)
        case codeBlock(String, String)
        case divider
    }
}

private enum MarkdownBlockParser {
    static func parse(_ source: String) -> [MarkdownBlock] {
        let lines = source.replacingOccurrences(of: "\r\n", with: "\n").split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        var blocks: [MarkdownBlock] = []
        var paragraphBuffer: [String] = []
        var quoteBuffer: [String] = []
        var codeBuffer: [String] = []
        var inCodeFence = false
        var codeLanguage = ""
        var nextId = 0

        func flushParagraph() {
            guard !paragraphBuffer.isEmpty else { return }
            blocks.append(MarkdownBlock(id: nextId, kind: .paragraph(paragraphBuffer.joined(separator: "\n"))))
            nextId += 1
            paragraphBuffer.removeAll()
        }

        func flushQuote() {
            guard !quoteBuffer.isEmpty else { return }
            blocks.append(MarkdownBlock(id: nextId, kind: .quote(quoteBuffer.joined(separator: "\n"))))
            nextId += 1
            quoteBuffer.removeAll()
        }

        for line in lines {
            let trimmed = line.trimmingCharacters(in: .whitespaces)

            if trimmed.hasPrefix("```") {
                if inCodeFence {
                    blocks.append(MarkdownBlock(id: nextId, kind: .codeBlock(codeLanguage, codeBuffer.joined(separator: "\n"))))
                    nextId += 1
                    codeBuffer.removeAll()
                    codeLanguage = ""
                    inCodeFence = false
                } else {
                    flushParagraph()
                    flushQuote()
                    inCodeFence = true
                    codeLanguage = String(trimmed.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                }
                continue
            }

            if inCodeFence {
                codeBuffer.append(line)
                continue
            }

            if trimmed.isEmpty {
                flushParagraph()
                flushQuote()
                continue
            }

            if trimmed == "---" || trimmed == "***" || trimmed == "___" {
                flushParagraph()
                flushQuote()
                blocks.append(MarkdownBlock(id: nextId, kind: .divider))
                nextId += 1
                continue
            }

            if trimmed.hasPrefix("> ") || trimmed == ">" {
                flushParagraph()
                let content = trimmed == ">" ? "" : String(trimmed.dropFirst(2))
                quoteBuffer.append(content)
                continue
            } else {
                flushQuote()
            }

            if let heading = parseHeading(trimmed) {
                flushParagraph()
                blocks.append(MarkdownBlock(id: nextId, kind: .heading(heading.0, heading.1)))
                nextId += 1
                continue
            }

            if trimmed.hasPrefix("- ") || trimmed.hasPrefix("* ") {
                flushParagraph()
                blocks.append(MarkdownBlock(id: nextId, kind: .bullet(String(trimmed.dropFirst(2)))))
                nextId += 1
                continue
            }

            if let numbered = parseNumbered(trimmed) {
                flushParagraph()
                blocks.append(MarkdownBlock(id: nextId, kind: .numbered(numbered.0, numbered.1)))
                nextId += 1
                continue
            }

            paragraphBuffer.append(line)
        }

        if inCodeFence {
            blocks.append(MarkdownBlock(id: nextId, kind: .codeBlock(codeLanguage, codeBuffer.joined(separator: "\n"))))
        }
        flushParagraph()
        flushQuote()
        return blocks
    }

    private static func parseHeading(_ line: String) -> (Int, String)? {
        var level = 0
        for ch in line {
            if ch == "#" { level += 1 } else { break }
        }
        guard (1...6).contains(level), line.dropFirst(level).first == " " else { return nil }
        return (level, String(line.dropFirst(level + 1)))
    }

    private static func parseNumbered(_ line: String) -> (String, String)? {
        guard let dotIdx = line.firstIndex(of: ".") else { return nil }
        let prefix = line[..<dotIdx]
        guard !prefix.isEmpty, prefix.allSatisfy(\.isNumber) else { return nil }
        let afterDot = line.index(after: dotIdx)
        guard afterDot < line.endIndex, line[afterDot] == " " else { return nil }
        let restStart = line.index(after: afterDot)
        return (String(prefix), String(line[restStart...]))
    }
}
