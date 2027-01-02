import AipaCore
import Testing

@Suite("AvailableModels & Orchestrator Picker Tests")
struct AvailableModelsTests {
    @Test("Validates Orchestrator variants with and without effort for Antigravity only")
    func validatesOrchestratorVariants() {
        #expect(AvailableModels.isValid("orchestrator", forProvider: "antigravity"))
        #expect(AvailableModels.isValid("orchestrator:neon", forProvider: "antigravity"))
        #expect(AvailableModels.isValid("orchestrator:neon@low", forProvider: "antigravity"))
        #expect(AvailableModels.isValid("orchestrator:carbon@high", forProvider: "antigravity"))
        #expect(AvailableModels.isValid("orchestrator:opus@medium", forProvider: "antigravity"))
        #expect(!AvailableModels.isValid("orchestrator:unknown", forProvider: "antigravity"))
        #expect(!AvailableModels.isValid("orchestrator:neon@high", forProvider: "codex"))
    }

    @Test("Formats full and compact labels for Orchestrator specs")
    func formatsOrchestratorLabels() {
        #expect(AvailableModels.label(for: "orchestrator:neon@high", provider: "antigravity") == "Orchestrator (Neon) · High")
        #expect(AvailableModels.label(for: "orchestrator:carbon@low", provider: "antigravity") == "Orchestrator (Carbon) · Light")
        #expect(AvailableModels.compactLabel(for: "orchestrator:opus@xhigh", provider: "antigravity") == "Orch · Opus · X-High")
        #expect(AvailableModels.icon(for: "orchestrator:carbon") == "point.3.connected.trianglepath.dotted")
    }
}
