// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "LanternKit",
    targets: [
        .target(name: "LanternCore"),
        .target(name: "LanternUI", dependencies: ["LanternCore"]),
    ]
)
