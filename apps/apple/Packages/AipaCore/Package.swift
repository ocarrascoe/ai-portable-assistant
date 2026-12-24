// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "AipaCore",
    platforms: [
        .iOS(.v17),
        .watchOS(.v10),
        .macOS(.v14),
    ],
    products: [
        .library(name: "AipaCore", targets: ["AipaCore"]),
    ],
    targets: [
        .target(
            name: "AipaCore",
            path: "Sources/AipaCore"
        ),
        .testTarget(
            name: "AipaCoreTests",
            dependencies: ["AipaCore"],
            path: "Tests/AipaCoreTests"
        ),
    ]
)
