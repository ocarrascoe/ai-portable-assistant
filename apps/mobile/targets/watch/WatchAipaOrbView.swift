import SwiftUI

enum WatchOrbState: Equatable {
    case idle
    case listening
    case thinking
    case working
    case waiting
    case offline

    func glowColor(in theme: WatchTheme) -> Color {
        switch self {
        case .idle: return theme.ringColor
        case .listening: return theme.listeningColor
        case .thinking: return theme.thinkingColor
        case .working: return theme.activeColor
        case .waiting: return theme.waitingColor
        case .offline: return theme.textSecondary.opacity(0.65)
        }
    }
}

struct WatchAipaOrbView: View {
    let state: WatchOrbState
    let size: CGFloat
    var theme: WatchTheme = .bosque

    @State private var pulse = false
    @State private var isBlinking = false
    @State private var wavePhase = false

    private var glow: Color {
        state.glowColor(in: theme)
    }

    var body: some View {
        ZStack {
            Circle()
                .fill(glow.opacity(pulse ? 0.24 : 0.10))
                .frame(width: size * 1.22, height: size * 1.22)
                .scaleEffect(pulse ? 1.07 : 0.96)

            Ellipse()
                .stroke(glow.opacity(state == .listening ? 0.68 : 0.40), lineWidth: 1.6)
                .frame(width: size * 1.44, height: size * 0.50)
                .rotationEffect(.degrees(-14))
                .scaleEffect(state == .listening && pulse ? 1.05 : 1.0)

            ZStack {
                Circle()
                    .fill(
                        RadialGradient(
                            colors: [
                                glow.opacity(0.20),
                                theme.orbHeadBg,
                                theme.orbHeadBg
                            ],
                            center: .topLeading,
                            startRadius: 4,
                            endRadius: size * 0.7
                        )
                    )
                    .frame(width: size, height: size)

                Circle()
                    .strokeBorder(glow, lineWidth: state == .listening ? 2.6 : 1.8)
                    .frame(width: size, height: size)
                    .shadow(color: glow.opacity(0.55), radius: 8)

                VStack(spacing: size * 0.13) {
                    HStack(spacing: size * 0.22) {
                        Capsule()
                            .fill(glow)
                            .frame(width: eyeWidth, height: eyeHeight)
                            .scaleEffect(y: isBlinking ? 0.12 : 1.0)
                        Capsule()
                            .fill(glow)
                            .frame(width: eyeWidth, height: eyeHeight)
                            .scaleEffect(y: isBlinking ? 0.12 : 1.0)
                    }

                    mouthView
                }
            }
            .offset(y: pulse ? -2 : 2)
        }
        .frame(width: size * 1.48, height: size * 1.18)
        .onAppear {
            withAnimation(.easeInOut(duration: 1.4).repeatForever(autoreverses: true)) {
                pulse = true
            }
        }
        .task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(state == .listening ? 2.4 : 4.0))
                if Task.isCancelled { break }
                withAnimation(.easeInOut(duration: 0.10)) { isBlinking = true }
                try? await Task.sleep(for: .milliseconds(120))
                withAnimation(.easeInOut(duration: 0.14)) { isBlinking = false }
            }
        }
        .onChange(of: state) { _, next in
            if next == .listening {
                withAnimation(.easeInOut(duration: 0.35).repeatForever(autoreverses: true)) {
                    wavePhase = true
                }
            } else {
                wavePhase = false
            }
        }
    }

    @ViewBuilder
    private var mouthView: some View {
        if state == .listening {
            HStack(spacing: 3) {
                ForEach(0..<5, id: \.self) { idx in
                    let high: CGFloat = idx.isMultiple(of: 2) ? size * 0.18 : size * 0.11
                    let low: CGFloat = idx.isMultiple(of: 2) ? size * 0.06 : size * 0.16
                    Capsule()
                        .fill(glow)
                        .frame(width: 3, height: wavePhase ? high : low)
                        .animation(
                            .easeInOut(duration: 0.28 + Double(idx) * 0.05)
                            .repeatForever(autoreverses: true),
                            value: wavePhase
                        )
                }
            }
            .frame(height: size * 0.20)
        } else if state == .thinking {
            HStack(spacing: 5) {
                ForEach(0..<3, id: \.self) { _ in
                    Circle()
                        .fill(glow)
                        .frame(width: 4.5, height: 4.5)
                        .opacity(pulse ? 1.0 : 0.35)
                }
            }
            .frame(height: size * 0.14)
        } else {
            Capsule()
                .fill(glow.opacity(0.9))
                .frame(width: size * 0.26, height: state == .waiting ? 4 : 3)
        }
    }

    private var eyeWidth: CGFloat { size * 0.13 }
    private var eyeHeight: CGFloat {
        switch state {
        case .listening: return size * 0.19
        case .thinking: return size * 0.10
        default: return size * 0.16
        }
    }
}
