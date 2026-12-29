import CryptoKit
import Foundation
import Testing
@testable import AipaCore

@Suite("AipaCore Contract & Security Tests")
struct AipaCoreTests {
    @Test("Read-only session flag is backward compatible")
    func readOnlySessionDecoding() throws {
        let base = "\"id\":\"s1\",\"title\":\"Chat\",\"workspace\":\"/tmp\",\"status\":\"idle\""
        let legacy = Data("{\(base)}".utf8)
        let readOnly = Data("{\(base),\"read_only\":true}".utf8)
        #expect(try JSONDecoder().decode(AgentSession.self, from: legacy).readOnly == false)
        #expect(try JSONDecoder().decode(AgentSession.self, from: readOnly).readOnly == true)
    }

    @Test("Tracker quick action uses the broker dispatch contract")
    func trackerQuickActionPayload() throws {
        let data = try JSONEncoder().encode(TrackerDispatchPayload(session_id: "session-1", action: .tests))
        let json = try #require(JSONSerialization.jsonObject(with: data) as? [String: String])
        #expect(json == ["session_id": "session-1", "action": "tests"])
    }

    @Test("AipaWidgetSnapshot round-trips cleanly with theme metadata")
    func widgetSnapshotRoundTrip() throws {
        let snap = AipaWidgetSnapshot(
            assistantName: "AIPA",
            profileLabel: "Empresa",
            themeId: AipaThemeId.cosmos.rawValue,
            runningCount: 2,
            waitingCount: 1,
            isRecording: false,
            statusText: "1 aprobacion(es)"
        )
        let data = try JSONEncoder().encode(snap)
        let decoded = try JSONDecoder().decode(AipaWidgetSnapshot.self, from: data)
        #expect(decoded == snap)
        #expect(decoded.themeId == "cosmos")
    }

    @Test("PairingURIParser accepts HTTPS and loopback HTTP, rejects remote HTTP")
    func pairingUriParsing() {
        let valid = PairingURIParser.parse("aipa://pair?url=https://mac.example.ts.net&token=aipa_secret&profile=personal&agent=antigravity&tracker=local_markdown&pair_code=123456")
        guard case .success(let parsed) = valid else {
            Issue.record("Expected valid pairing URI to succeed")
            return
        }
        #expect(parsed.url == "https://mac.example.ts.net")
        #expect(parsed.token == "aipa_secret")
        #expect(parsed.profile == .personal)
        #expect(parsed.agentProvider == "antigravity")
        #expect(parsed.pairingCode == "123456")

        let loopback = TransportSecurity.validateBrokerURL("http://127.0.0.1:8765")
        guard case .success = loopback else {
            Issue.record("Loopback HTTP should be allowed")
            return
        }

        let remoteHttp = TransportSecurity.validateBrokerURL("http://192.168.1.50:8765")
        guard case .failure(.insecureTransport) = remoteHttp else {
            Issue.record("Non-loopback HTTP must be rejected")
            return
        }
    }

    @Test("ApprovalSigner produces broker-compatible Ed25519 signature")
    func approvalSigning() throws {
        let privateKey = Curve25519.Signing.PrivateKey()
        let interaction = PendingInteraction(
            id: "int-1",
            kind: "command",
            title: "Run tests",
            command: "cargo test",
            filePath: nil,
            preview: "cargo test",
            truncated: false,
            actionSha256: nil,
            challengeNonce: "abc123nonce",
            challengeExpiresAt: "2026-12-25T00:00:00Z"
        )

        let proof = try ApprovalSigner.signCanonicalMessage(
            privateKey: privateKey,
            deviceId: "iphone-test",
            sessionId: "sess-1",
            interaction: interaction
        )
        #expect(proof.deviceId == "iphone-test")
        #expect(proof.nonce == "abc123nonce")

        let hash = ApprovalSigner.computeActionSha256(sessionId: "sess-1", interaction: interaction)
        let msg = ApprovalSigner.canonicalApprovalMessage(
            sessionId: "sess-1",
            interactionId: "int-1",
            actionSha256: hash,
            nonce: "abc123nonce",
            expiresAt: "2026-12-25T00:00:00Z"
        )
        let sigData = try #require(Data(base64Encoded: proof.signature))
        #expect(privateKey.publicKey.isValidSignature(sigData, for: Data(msg.utf8)))
    }

    @Test("MarkdownSpeech strips markdown and summarizes concisely")
    func markdownSpeechTests() {
        let raw = "## Resumen\nCompilacion terminada con **exito** y `cargo test` en [logs](https://example.com).\n```sh\necho ok\n```\nAdemas se revisaron veinte archivos adicionales de configuracion y documentacion extensa para el futuro."
        let plain = MarkdownSpeech.plainText(raw)
        #expect(!plain.contains("**"))
        #expect(!plain.contains("`"))
        #expect(!plain.contains("https://example.com"))
        #expect(plain.contains("bloque de codigo en pantalla"))

        let brief = MarkdownSpeech.summarizeForSpeech(raw, maxChars: 120)
        #expect(brief.count <= 120)
        #expect(brief.contains("Compilacion terminada"))
    }

    @Test("Broker DTOs decode real broker JSON payloads cleanly")
    func brokerDecodingContracts() throws {
        let capJSON = """
        {
          "profile": "personal",
          "agent_provider": "antigravity",
          "tracker_provider": "local_markdown",
          "agent_connected": true,
          "features": { "voice": true, "trackers": true, "enterprise_safe": false, "approval_signing_required": false },
          "extensions": ["reminders", "notes"],
          "agents": [{ "id": "antigravity", "connected": true, "default": true }]
        }
        """
        let caps = try JSONDecoder().decode(CapabilitiesResponse.self, from: Data(capJSON.utf8))
        #expect(caps.profile == .personal)
        #expect(caps.extensions.count == 2)
        #expect(caps.agents.first?.isDefault == true)

        let trackerJSON = """
        {
          "id": "KB-01",
          "key": "KB-01",
          "summary": "Test item",
          "status": "En progreso",
          "priority": "P0",
          "description": "Details",
          "url": null,
          "provider": "local_markdown"
        }
        """
        let item = try JSONDecoder().decode(TrackerItem.self, from: Data(trackerJSON.utf8))
        #expect(item.projectGroup == "KB")
        #expect(item.bucket == .inProgress)
    }

    @Test("All themes keep distinct semantic state colors")
    func themeSemanticSeparation() {
        for themeId in AipaThemeId.allCases {
            let p = AipaPalette.resolve(themeId)
            #expect(p.ringIdleHex != p.workingHex)
            #expect(p.workingHex != p.speakingHex)
            #expect(p.speakingHex != p.errorHex)
            #expect(p.waitingHex != p.speakingHex)
            #expect(p.listeningHex != p.errorHex)
        }
    }
}
