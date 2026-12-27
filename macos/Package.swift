// swift-tools-version:5.7
import PackageDescription

let package = Package(
    name: "InkLadder",
    platforms: [.macOS(.v12)],
    targets: [
        .executableTarget(
            name: "InkLadder",
            path: "Sources/InkLadder"
        )
    ]
)