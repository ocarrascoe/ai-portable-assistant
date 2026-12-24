import CryptoKit
import Foundation
#if canImport(LocalAuthentication)
import LocalAuthentication
#endif

public struct ApprovalSigner: Sendable {
    private let storage: any SecretStorage

    public init(storage: any SecretStorage = KeychainStore()) {
        self.storage = storage
    }

    /// Exact canonical SHA-256 digest matching `apps/broker-rs/src/approval_auth.rs`.
    public static func computeActionSha256(sessionId: String, interaction: PendingInteraction) -> String {
        let payload = [
            "v1",
            sessionId.trimmingCharacters(in: .whitespacesAndNewlines),
            interaction.id.trimmingCharacters(in: .whitespacesAndNewlines),
            interaction.kind.trimmingCharacters(in: .whitespacesAndNewlines),
            interaction.command ?? "",
            interaction.filePath ?? "",
            interaction.preview ?? "",
        ].joined(separator: "\n")
        let digest = SHA256.hash(data: Data(payload.utf8))
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    /// Exact canonical approval string signed by Ed25519 private key.
    public static func canonicalApprovalMessage(
        sessionId: String,
        interactionId: String,
        actionSha256: String,
        nonce: String,
        expiresAt: String
    ) -> String {
        [
            "aipa-approve-v1",
            sessionId.trimmingCharacters(in: .whitespacesAndNewlines),
            interactionId.trimmingCharacters(in: .whitespacesAndNewlines),
            actionSha256.trimmingCharacters(in: .whitespacesAndNewlines),
            nonce.trimmingCharacters(in: .whitespacesAndNewlines),
            expiresAt.trimmingCharacters(in: .whitespacesAndNewlines),
        ].joined(separator: "\n")
    }

    public func loadOrCreatePrivateKey(profileId: String) throws -> Curve25519.Signing.PrivateKey {
        let account = "ed25519:\(profileId)"
        if let raw = storage.load(account: account) {
            return try Curve25519.Signing.PrivateKey(rawRepresentation: raw)
        }
        let created = Curve25519.Signing.PrivateKey()
        try storage.save(created.rawRepresentation, account: account)
        return created
    }

    public func publicKeyBase64(profileId: String) throws -> String {
        let key = try loadOrCreatePrivateKey(profileId: profileId)
        return key.publicKey.rawRepresentation.base64EncodedString()
    }

    /// Pure signing helper suitable for unit testing without Keychain or UI prompts.
    public static func signCanonicalMessage(
        privateKey: Curve25519.Signing.PrivateKey,
        deviceId: String,
        sessionId: String,
        interaction: PendingInteraction
    ) throws -> ApprovalProof {
        guard let nonce = interaction.challengeNonce, !nonce.isEmpty,
              let expiresAt = interaction.challengeExpiresAt, !expiresAt.isEmpty else {
            throw AipaError.cryptoError("Falta challenge_nonce o challenge_expires_at en la interaccion.")
        }
        let actionHash = interaction.actionSha256 ?? computeActionSha256(sessionId: sessionId, interaction: interaction)
        let message = canonicalApprovalMessage(
            sessionId: sessionId,
            interactionId: interaction.id,
            actionSha256: actionHash,
            nonce: nonce,
            expiresAt: expiresAt
        )
        let signature = try privateKey.signature(for: Data(message.utf8))
        return ApprovalProof(
            deviceId: deviceId,
            nonce: nonce,
            signature: signature.base64EncodedString()
        )
    }

    public func signApproval(
        profileId: String,
        deviceId: String,
        sessionId: String,
        interaction: PendingInteraction,
        requireBiometrics: Bool
    ) async throws -> ApprovalProof {
        if requireBiometrics {
            try await authenticateUser(reason: "Confirma la aprobacion de '\(interaction.title)'")
        }
        let key = try loadOrCreatePrivateKey(profileId: profileId)
        return try Self.signCanonicalMessage(
            privateKey: key,
            deviceId: deviceId,
            sessionId: sessionId,
            interaction: interaction
        )
    }

    private func authenticateUser(reason: String) async throws {
        #if canImport(LocalAuthentication) && !os(watchOS)
        let context = LAContext()
        var error: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
            throw AipaError.biometricFailed(error?.localizedDescription ?? "Autenticacion biometrica no disponible.")
        }
        let ok = try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)
        if !ok {
            throw AipaError.biometricFailed("Autenticacion cancelada.")
        }
        #endif
    }
}
