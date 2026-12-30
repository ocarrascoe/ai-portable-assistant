import AipaCore
import Testing

@Suite("Device Transfer Codec Tests")
struct DeviceTransferCodecTests {
    @Test("Round-trips profiles, tokens, theme, language, and quick prompts")
    func roundTrip() throws {
        let profile = SavedProfile(
            id: "prof-1",
            label: "Personal",
            assistantName: "TestBot",
            brokerUrl: "https://host.tailnet.ts.net",
            profile: .personal,
            agentProvider: "antigravity",
            trackerProvider: "local_markdown",
            anchorSessionId: "sess-anchor",
            targetDevices: ["iphone", "ipad"]
        )
        let bundle = DeviceTransferBundle(
            profiles: [DeviceTransferProfile(profile: profile, token: "secret-tok-123")],
            activeProfileId: "prof-1",
            themeId: AipaThemeId.atardecer.rawValue,
            themePreference: AipaThemePreference.atardecer.rawValue,
            language: AppLanguage.es.rawValue,
            ttsEnabled: true,
            reviewVoiceBeforeSend: false,
            homeShortcutModuleId: "media-remote",
            quickPrompts: [QuickPromptChip(label: "Status", prompt: "Give status", mode: .send)]
        )

        let uri = try DeviceTransferCodec.encode(bundle)
        #expect(uri.hasPrefix("aipa://transfer?v=1&data="))

        let decoded = try DeviceTransferCodec.decode(uri)
        #expect(decoded == bundle)
    }

    @Test("Rejects remote insecure HTTP broker URLs")
    func rejectsInsecureURL() throws {
        let bad = SavedProfile(
            id: "bad-1",
            label: "Bad",
            assistantName: "BadBot",
            brokerUrl: "http://evil.example.com",
            profile: .personal,
            agentProvider: "copilot",
            trackerProvider: "none"
        )
        let bundle = DeviceTransferBundle(profiles: [DeviceTransferProfile(profile: bad, token: "t")])
        let uri = try DeviceTransferCodec.encode(bundle)
        #expect(throws: DeviceTransferError.insecureBrokerURL("http://evil.example.com")) {
            _ = try DeviceTransferCodec.decode(uri)
        }
    }

    @Test("Rejects malformed transfer URI and empty profiles")
    func rejectsInvalidInputs() {
        #expect(throws: DeviceTransferError.invalidURI) {
            _ = try DeviceTransferCodec.decode("https://example.com")
        }
        #expect(throws: DeviceTransferError.emptyProfiles) {
            _ = try DeviceTransferCodec.encode(DeviceTransferBundle(profiles: []))
        }
    }
}
