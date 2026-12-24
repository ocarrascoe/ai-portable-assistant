import AipaCore
import CoreLocation
import Foundation
import os

public struct AutoThemeResolution: Sendable, Equatable {
    public let themeId: AipaThemeId
    public let summary: String

    public init(themeId: AipaThemeId, summary: String) {
        self.themeId = themeId
        self.summary = summary
    }
}

/// Resolves the cozy theme automatically using local time, optional location permission,
/// and Open-Meteo (zero API keys). Falls back gracefully to local time when denied or offline.
@MainActor
public final class AutoThemeCoordinator: NSObject {
    public static let shared = AutoThemeCoordinator()

    private let manager = CLLocationManager()
    private var locationContinuation: CheckedContinuation<CLLocation?, Never>?
    private var lastResolved: (date: Date, result: AutoThemeResolution)?

    public override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyKilometer
    }

    public func resolve(forceRefresh: Bool = false) async -> AutoThemeResolution {
        if !forceRefresh,
           let cached = lastResolved,
           Date().timeIntervalSince(cached.date) < 600 {
            return cached.result
        }

        let hour = Calendar.current.component(.hour, from: Date())
        let fallback = Self.resolveFromHour(hour)

        guard let location = await requestSingleLocation() else {
            let result = AutoThemeResolution(themeId: fallback, summary: "Por hora local (\(hour):00)")
            lastResolved = (Date(), result)
            return result
        }

        if let weather = await fetchCurrentWeather(lat: location.coordinate.latitude, lon: location.coordinate.longitude) {
            let resolved = Self.resolveFromWeather(
                hour: hour,
                isDay: weather.isDay == 1,
                cloudCover: weather.cloudCover,
                weatherCode: weather.weatherCode,
                temperatureC: weather.temperature
            )
            lastResolved = (Date(), resolved)
            return resolved
        }

        let result = AutoThemeResolution(themeId: fallback, summary: "Por hora local (\(hour):00)")
        lastResolved = (Date(), result)
        return result
    }

    public static func resolveFromHour(_ hour: Int) -> AipaThemeId {
        switch hour {
        case 21...23, 0...5: return .cosmos
        case 6...7, 18...20: return .atardecer
        case 8...11: return .invernadero
        default: return .bosque
        }
    }

    public static func resolveFromWeather(
        hour: Int,
        isDay: Bool,
        cloudCover: Double,
        weatherCode: Int,
        temperatureC: Double
    ) -> AutoThemeResolution {
        let tempLabel = "\(Int(temperatureC.rounded()))°C"
        if !isDay || hour >= 21 || hour < 6 {
            return AutoThemeResolution(themeId: .cosmos, summary: "Noche · \(tempLabel) -> Cosmos")
        }
        if hour < 8 || hour >= 17 {
            return AutoThemeResolution(themeId: .atardecer, summary: "Luz de tarde · \(tempLabel) -> Atardecer")
        }
        if weatherCode >= 51 || cloudCover >= 65 {
            let desc = weatherCode >= 51 ? "Lluvia" : "Nublado"
            return AutoThemeResolution(themeId: .bosque, summary: "\(desc) · \(tempLabel) -> Bosque")
        }
        return AutoThemeResolution(themeId: .invernadero, summary: "Despejado · \(tempLabel) -> Invernadero")
    }

    private func requestSingleLocation() async -> CLLocation? {
        #if os(iOS)
        let status = manager.authorizationStatus
        if status == .denied || status == .restricted {
            return nil
        }
        if let existing = manager.location, Date().timeIntervalSince(existing.timestamp) < 1800 {
            return existing
        }
        return await withCheckedContinuation { continuation in
            locationContinuation?.resume(returning: nil)
            locationContinuation = continuation
            if status == .notDetermined {
                manager.requestWhenInUseAuthorization()
            } else {
                manager.requestLocation()
            }
            Task { [weak self] in
                try? await Task.sleep(nanoseconds: 6_000_000_000)
                await MainActor.run {
                    if let pending = self?.locationContinuation {
                        self?.locationContinuation = nil
                        pending.resume(returning: nil)
                    }
                }
            }
        }
        #else
        return nil
        #endif
    }

    private struct OpenMeteoCurrent: Decodable {
        let isDay: Int
        let cloudCover: Double
        let weatherCode: Int
        let temperature: Double

        enum CodingKeys: String, CodingKey {
            case isDay = "is_day"
            case cloudCover = "cloud_cover"
            case weatherCode = "weather_code"
            case temperature = "temperature_2m"
        }
    }

    private struct OpenMeteoResponse: Decodable {
        let current: OpenMeteoCurrent
    }

    private func fetchCurrentWeather(lat: Double, lon: Double) async -> OpenMeteoCurrent? {
        let urlString = "https://api.open-meteo.com/v1/forecast?latitude=\(lat)&longitude=\(lon)&current=temperature_2m,is_day,cloud_cover,weather_code"
        guard let url = URL(string: urlString) else { return nil }
        var req = URLRequest(url: url)
        req.timeoutInterval = 5
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse,
              (200...299).contains(http.statusCode),
              let parsed = try? JSONDecoder().decode(OpenMeteoResponse.self, from: data) else {
            return nil
        }
        return parsed.current
    }

    fileprivate func finishLocation(_ location: CLLocation?) {
        guard let pending = locationContinuation else { return }
        locationContinuation = nil
        pending.resume(returning: location)
    }

    fileprivate func handleAuthorizationChanged(_ status: CLAuthorizationStatus) {
        #if os(iOS)
        if status == .authorizedWhenInUse || status == .authorizedAlways {
            manager.requestLocation()
        } else if status == .denied || status == .restricted {
            finishLocation(nil)
        }
        #endif
    }
}

extension AutoThemeCoordinator: CLLocationManagerDelegate {
    nonisolated public func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let loc = locations.last
        Task { @MainActor in self.finishLocation(loc) }
    }

    nonisolated public func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        Task { @MainActor in self.finishLocation(nil) }
    }

    nonisolated public func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        Task { @MainActor in self.handleAuthorizationChanged(status) }
    }
}
