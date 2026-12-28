import AipaCore
import XCTest

final class AppLanguageTests: XCTestCase {
    func testResolveDefaultDetectsSpanishAndFallsBackToEnglish() {
        XCTAssertEqual(AppLanguage.resolveDefault(preferredLanguages: ["en-US", "es-ES"]), .en)
        XCTAssertEqual(AppLanguage.resolveDefault(preferredLanguages: ["es-ES", "en-US"]), .es)
        XCTAssertEqual(AppLanguage.resolveDefault(preferredLanguages: ["fr-FR"]), .en)
        XCTAssertEqual(AppLanguage.resolveDefault(preferredLanguages: []), .en)
    }

    func testTrReturnsMatchingLanguageString() {
        XCTAssertEqual(AppLanguage.es.tr("Ajustes", "Settings"), "Ajustes")
        XCTAssertEqual(AppLanguage.en.tr("Ajustes", "Settings"), "Settings")
    }
}
