import SwiftUI

enum WatchThemeId: String, Equatable {
    case bosque
    case invernadero
    case atardecer
    case cosmos
}

struct WatchTheme: Equatable {
    let id: WatchThemeId
    let name: String
    let bgCanvas: Color
    let bgCard: Color
    let bgPill: Color
    let borderSubtle: Color
    let textPrimary: Color
    let textSecondary: Color
    let accentPrimary: Color
    let accentWarm: Color
    let orbHeadBg: Color
    let ringColor: Color
    let activeColor: Color
    let thinkingColor: Color
    let listeningColor: Color
    let speakingColor: Color
    let waitingColor: Color
    let errorColor: Color
    let badgeTextColor: Color
    let particleColors: [Color]

    static func resolve(_ rawId: String?) -> WatchTheme {
        switch WatchThemeId(rawValue: (rawId ?? "").lowercased()) {
        case .invernadero: return .invernadero
        case .atardecer: return .atardecer
        case .cosmos: return .cosmos
        case .bosque, .none: return .bosque
        }
    }

    static let bosque = WatchTheme(
        id: .bosque,
        name: "Bosque Nocturno",
        bgCanvas: Color(hex: 0x131712),
        bgCard: Color(hex: 0x20261D, alpha: 0.90),
        bgPill: Color(hex: 0x181D16, alpha: 0.92),
        borderSubtle: Color(hex: 0xE0D1B4, alpha: 0.16),
        textPrimary: Color(hex: 0xF3ECE0),
        textSecondary: Color(hex: 0xC4BEA9),
        accentPrimary: Color(hex: 0x86B083),
        accentWarm: Color(hex: 0xE3B26B),
        orbHeadBg: Color(hex: 0x181E17),
        ringColor: Color(hex: 0x759B7B),
        activeColor: Color(hex: 0xFFD166),
        thinkingColor: Color(hex: 0xC084FC),
        listeningColor: Color(hex: 0x38BDF8),
        speakingColor: Color(hex: 0x2EE6A6),
        waitingColor: Color(hex: 0x60A5FA),
        errorColor: Color(hex: 0xF87171),
        badgeTextColor: Color(hex: 0x131712),
        particleColors: [
            Color(hex: 0xE6BA6E),
            Color(hex: 0xA8C686),
            Color(hex: 0xF3D89B),
        ]
    )

    static let invernadero = WatchTheme(
        id: .invernadero,
        name: "Invernadero Matinal",
        bgCanvas: Color(hex: 0x1D2721),
        bgCard: Color(hex: 0x28362D, alpha: 0.90),
        bgPill: Color(hex: 0x202C24, alpha: 0.92),
        borderSubtle: Color(hex: 0xDAEADB, alpha: 0.16),
        textPrimary: Color(hex: 0xEEF4EE),
        textSecondary: Color(hex: 0xC2D4C4),
        accentPrimary: Color(hex: 0x86C995),
        accentWarm: Color(hex: 0xECC273),
        orbHeadBg: Color(hex: 0x1F2C24),
        ringColor: Color(hex: 0x6CA37A),
        activeColor: Color(hex: 0xFFD166),
        thinkingColor: Color(hex: 0xC084FC),
        listeningColor: Color(hex: 0x38BDF8),
        speakingColor: Color(hex: 0x2EE6A6),
        waitingColor: Color(hex: 0x60A5FA),
        errorColor: Color(hex: 0xF87171),
        badgeTextColor: Color(hex: 0x131C16),
        particleColors: [
            Color(hex: 0xECC273),
            Color(hex: 0x86C995),
            Color(hex: 0xF3D89B),
        ]
    )

    static let atardecer = WatchTheme(
        id: .atardecer,
        name: "Atardecer Ambar",
        bgCanvas: Color(hex: 0x1A1213),
        bgCard: Color(hex: 0x2A1D1C, alpha: 0.90),
        bgPill: Color(hex: 0x211616, alpha: 0.92),
        borderSubtle: Color(hex: 0xF4C6A4, alpha: 0.16),
        textPrimary: Color(hex: 0xF7EDE4),
        textSecondary: Color(hex: 0xCFB7A9),
        accentPrimary: Color(hex: 0xE08A5E),
        accentWarm: Color(hex: 0xF0B66B),
        orbHeadBg: Color(hex: 0x241718),
        ringColor: Color(hex: 0xB8A398),
        activeColor: Color(hex: 0xFFD166),
        thinkingColor: Color(hex: 0xC084FC),
        listeningColor: Color(hex: 0x38BDF8),
        speakingColor: Color(hex: 0x34D399),
        waitingColor: Color(hex: 0x60A5FA),
        errorColor: Color(hex: 0xEF4444),
        badgeTextColor: Color(hex: 0x1A1213),
        particleColors: [
            Color(hex: 0xF0B065),
            Color(hex: 0xDF7D59),
            Color(hex: 0xF6CF92),
        ]
    )

    static let cosmos = WatchTheme(
        id: .cosmos,
        name: "Cosmos Estelar",
        bgCanvas: Color(hex: 0x090A0F),
        bgCard: Color(hex: 0x121622, alpha: 0.90),
        bgPill: Color(hex: 0x0D0F15, alpha: 0.92),
        borderSubtle: Color(hex: 0xFFFFFF, alpha: 0.11),
        textPrimary: Color(hex: 0xF8FAFC),
        textSecondary: Color(hex: 0x94A3B8),
        accentPrimary: Color(hex: 0x38BDF8),
        accentWarm: Color(hex: 0xF59E0B),
        orbHeadBg: Color(hex: 0x0A0D14),
        ringColor: Color(hex: 0x5B8DEF),
        activeColor: Color(hex: 0xFBBF24),
        thinkingColor: Color(hex: 0xC084FC),
        listeningColor: Color(hex: 0x22D3EE),
        speakingColor: Color(hex: 0x34D399),
        waitingColor: Color(hex: 0xF472B6),
        errorColor: Color(hex: 0xF87171),
        badgeTextColor: Color(hex: 0x042F2E),
        particleColors: [
            Color(hex: 0x93C5FD),
            Color(hex: 0xE2E8F0),
            Color(hex: 0x5EEAD4),
        ]
    )
}

struct WatchAmbientBackdrop: View {
    let theme: WatchTheme

    @State private var shimmer = false

    private let motes: [(x: CGFloat, y: CGFloat, r: CGFloat)] = [
        (0.16, 0.18, 2.4),
        (0.84, 0.14, 2.0),
        (0.78, 0.42, 2.8),
        (0.14, 0.66, 2.2),
        (0.88, 0.76, 2.4),
        (0.32, 0.88, 2.0),
        (0.56, 0.11, 1.8),
    ]

    var body: some View {
        GeometryReader { geo in
            ZStack {
                theme.bgCanvas

                RadialGradient(
                    colors: [
                        theme.accentPrimary.opacity(0.24),
                        theme.bgCanvas.opacity(0.0),
                    ],
                    center: .topTrailing,
                    startRadius: 4,
                    endRadius: max(geo.size.width, geo.size.height) * 0.78
                )

                RadialGradient(
                    colors: [
                        theme.accentWarm.opacity(0.16),
                        theme.bgCanvas.opacity(0.0),
                    ],
                    center: .bottomLeading,
                    startRadius: 4,
                    endRadius: max(geo.size.width, geo.size.height) * 0.72
                )

                ForEach(Array(motes.enumerated()), id: \.offset) { idx, mote in
                    let color = theme.particleColors[idx % max(1, theme.particleColors.count)]
                    let lit = shimmer ? idx.isMultiple(of: 2) : !idx.isMultiple(of: 2)
                    Circle()
                        .fill(color.opacity(lit ? 0.62 : 0.18))
                        .frame(width: mote.r, height: mote.r)
                        .position(
                            x: geo.size.width * mote.x,
                            y: geo.size.height * mote.y + (shimmer ? -2 : 2)
                        )
                }
            }
        }
        .ignoresSafeArea()
        .onAppear {
            withAnimation(.easeInOut(duration: 3.2).repeatForever(autoreverses: true)) {
                shimmer = true
            }
        }
    }
}

struct WatchRefreshToolbarButton: View {
    let theme: WatchTheme
    var isLoading: Bool = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            ZStack {
                Circle()
                    .fill(theme.bgPill)
                    .overlay(Circle().stroke(theme.borderSubtle, lineWidth: 1))
                if isLoading {
                    ProgressView()
                        .tint(theme.accentPrimary)
                        .scaleEffect(0.75)
                } else {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(theme.textPrimary)
                }
            }
            .frame(width: 30, height: 30)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Actualizar")
    }
}

extension View {
    @ViewBuilder
    func watchPrimaryHandGesture(enabled: Bool = true) -> some View {
        if #available(watchOS 11.0, *) {
            self.handGestureShortcut(.primaryAction, isEnabled: enabled)
        } else {
            self
        }
    }
}

private extension Color {
    init(hex: UInt32, alpha: Double = 1.0) {
        let r = Double((hex >> 16) & 0xFF) / 255.0
        let g = Double((hex >> 8) & 0xFF) / 255.0
        let b = Double(hex & 0xFF) / 255.0
        self.init(red: r, green: g, blue: b, opacity: alpha)
    }
}
