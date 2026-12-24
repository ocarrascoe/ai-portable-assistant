import Foundation
import Security

public protocol SecretStorage: Sendable {
    func save(_ data: Data, account: String) throws
    func load(account: String) -> Data?
    func delete(account: String)
}

public final class KeychainStore: SecretStorage, Sendable {
    private let service: String

    public init(service: String = "dev.aipa.assistant.native") {
        self.service = service
    }

    public func save(_ data: Data, account: String) throws {
        let baseQuery: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(baseQuery as CFDictionary)

        var addQuery = baseQuery
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(addQuery as CFDictionary, nil)
        guard status == errSecSuccess else {
            throw AipaError.keychainError(status)
        }
    }

    public func load(account: String) -> Data? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess, let data = result as? Data else {
            return nil
        }
        return data
    }

    public func delete(account: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(query as CFDictionary)
    }

    public func saveToken(_ token: String, for profileId: String) throws {
        let account = "token:\(profileId)"
        if token.isEmpty {
            delete(account: account)
            return
        }
        try save(Data(token.utf8), account: account)
    }

    public func loadToken(for profileId: String) -> String? {
        guard let data = load(account: "token:\(profileId)") else { return nil }
        return String(data: data, encoding: .utf8)
    }

    public func deleteProfileSecrets(for profileId: String) {
        delete(account: "token:\(profileId)")
        delete(account: "ed25519:\(profileId)")
    }
}
