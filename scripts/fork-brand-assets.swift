// Regenerates every Builder HQ "Ink" fork icon, logo, menu bar template, and
// macOS 26+ Liquid Glass Assets.car under frontend/assets/fork/.
//
// Sources:
//   - Geist weight 800 (OFL) from frontend/node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2
//   - Ink geometry (824x824 #161615 squircle at 100, rx 185, top sheen; 440x440 #f4f3f1 tile with Geist 800 "B" cutout;
//     dev orange pill 420x152 at y 772, rx 34, #f59f0b with Geist 800 "DEV" in #1a1205)
//   - frontend/assets/fork/brand/BuilderHQ.icon/icon.json (Icon Composer document)
//
// Needs macOS 26+ with Xcode (actool, iconutil) and installed frontend/node_modules.
// Run from anywhere inside the repository:
//   swift scripts/fork-brand-assets.swift
//
// Outputs are committed. Never edit generated binaries by hand: change this
// script or BuilderHQ.icon/icon.json and rerun.
import AppKit
import CoreText
import Foundation
import ImageIO
import UniformTypeIdentifiers

let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
let fm = FileManager.default
let forkAssets = root.appendingPathComponent("frontend/assets/fork")
let forkBrand = forkAssets.appendingPathComponent("brand")
let iconBundle = forkBrand.appendingPathComponent("BuilderHQ.icon")
let geistFontURL = root.appendingPathComponent("frontend/node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2")
let tmp = fm.temporaryDirectory.appendingPathComponent("ao-fork-brand-\(ProcessInfo.processInfo.processIdentifier)")
try? fm.removeItem(at: tmp)
try fm.createDirectory(at: tmp, withIntermediateDirectories: true)
defer { try? fm.removeItem(at: tmp) }

let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!

// MARK: - Helpers

@discardableResult
func run(_ executable: String, _ arguments: [String]) -> String {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: executable)
    process.arguments = arguments
    let pipe = Pipe()
    process.standardOutput = pipe
    process.standardError = pipe
    try! process.run()
    let output = String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
    process.waitUntilExit()
    guard process.terminationStatus == 0 else {
        fatalError("\(executable) \(arguments.joined(separator: " ")) failed:\n\(output)")
    }
    return output
}

func temporary(_ name: String) -> URL { tmp.appendingPathComponent(name) }

func write(_ data: Data, to relative: String) {
    let url = root.appendingPathComponent(relative)
    try! fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try! data.write(to: url)
    print("wrote \(relative)")
}

func fmt(_ v: CGFloat) -> String {
    let s = String(format: "%.3f", Double(v))
    if !s.contains(".") { return s }
    var out = s
    while out.hasSuffix("0") { out.removeLast() }
    if out.hasSuffix(".") { out.removeLast() }
    return out == "-0" ? "0" : out
}

func svgPath(from cgPath: CGPath) -> String {
    var parts: [String] = []
    cgPath.applyWithBlock { ptr in
        let el = ptr.pointee
        let pts = el.points
        switch el.type {
        case .moveToPoint:
            parts.append("M\(fmt(pts[0].x)) \(fmt(pts[0].y))")
        case .addLineToPoint:
            parts.append("L\(fmt(pts[0].x)) \(fmt(pts[0].y))")
        case .addQuadCurveToPoint:
            parts.append("Q\(fmt(pts[0].x)) \(fmt(pts[0].y)) \(fmt(pts[1].x)) \(fmt(pts[1].y))")
        case .addCurveToPoint:
            parts.append("C\(fmt(pts[0].x)) \(fmt(pts[0].y)) \(fmt(pts[1].x)) \(fmt(pts[1].y)) \(fmt(pts[2].x)) \(fmt(pts[2].y))")
        case .closeSubpath:
            parts.append("Z")
        @unknown default:
            break
        }
    }
    return parts.joined()
}

// MARK: - Geist 800 Outlines (OFL, no system font)

guard fm.fileExists(atPath: geistFontURL.path) else {
    fatalError("Missing Geist variable font at \(geistFontURL.path). Run bun install in frontend/ first.")
}
let geistData = try Data(contentsOf: geistFontURL) as CFData
guard let descriptors = CTFontManagerCreateFontDescriptorsFromData(geistData) as? [CTFontDescriptor],
      let baseDesc = descriptors.first else {
    fatalError("CoreText could not load Geist font descriptors from \(geistFontURL.path)")
}
let wghtTag = Int(0x77676874) // 'wght'
let geist800Desc = CTFontDescriptorCreateCopyWithAttributes(
    baseDesc,
    [kCTFontVariationAttribute: [wghtTag: 800.0]] as CFDictionary
)

/// Outlines `text` from Geist weight 800 in SVG top-down coordinates,
/// optically centered around `centerX` on `baselineY`.
func outlineGeist800(_ text: String, fontSize: CGFloat, centerX: CGFloat, baselineY: CGFloat, tracking: CGFloat = 0) -> CGPath {
    let font = CTFontCreateWithFontDescriptor(geist800Desc, fontSize, nil)
    let chars = Array(text.utf16)
    var glyphs = [CGGlyph](repeating: 0, count: chars.count)
    CTFontGetGlyphsForCharacters(font, chars, &glyphs, chars.count)
    var advances = [CGSize](repeating: .zero, count: chars.count)
    CTFontGetAdvancesForGlyphs(font, .horizontal, glyphs, &advances, chars.count)

    let totalAdvance = advances.reduce(0) { $0 + $1.width } + tracking * CGFloat(max(0, chars.count - 1))
    var curX = centerX - totalAdvance / 2
    let combined = CGMutablePath()
    for i in 0..<chars.count {
        if let glyphPath = CTFontCreatePathForGlyph(font, glyphs[i], nil) {
            // Flip CoreText Y-up coordinates into SVG top-down coordinates.
            let t = CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: curX, ty: baselineY)
            combined.addPath(glyphPath, transform: t)
        }
        curX += advances[i].width + tracking
    }
    let bounds = combined.boundingBox
    var shift = CGAffineTransform(translationX: centerX - bounds.midX, y: 0)
    return combined.copy(using: &shift)!
}

func roundedRectPathString(x: CGFloat, y: CGFloat, w: CGFloat, h: CGFloat, r: CGFloat) -> String {
    let x0 = fmt(x), y0 = fmt(y), x1 = fmt(x + w), y1 = fmt(y + h)
    let xr0 = fmt(x + r), xr1 = fmt(x + w - r), yr0 = fmt(y + r), yr1 = fmt(y + h - r), rad = fmt(r)
    return "M\(xr0) \(y0)H\(xr1)A\(rad) \(rad) 0 0 1 \(x1) \(yr0)V\(yr1)A\(rad) \(rad) 0 0 1 \(xr1) \(y1)H\(xr0)A\(rad) \(rad) 0 0 1 \(x0) \(yr1)V\(yr0)A\(rad) \(rad) 0 0 1 \(xr0) \(y0)Z"
}

// 24x24 canonical tile with Geist 800 "B" cut out (shared with BrandMark.tsx).
let bPath24 = outlineGeist800("B", fontSize: 16, centerX: 12, baselineY: 17.6)
let bPath24SVG = svgPath(from: bPath24)
let tile24RectSVG = roundedRectPathString(x: 0, y: 0, w: 24, h: 24, r: 6)
let tile24CompoundSVG = tile24RectSVG + bPath24SVG

// 1024x1024 Ink geometry (matching appicon.mjs).
let tileSize: CGFloat = 440
let tileOrigin: CGFloat = (1024 - tileSize) / 2 // 292
let tileScale: CGFloat = tileSize / 24
let tileRx: CGFloat = 6 * tileScale // 110
let bPath1024: CGPath = {
    var t = CGAffineTransform(translationX: tileOrigin, y: tileOrigin).scaledBy(x: tileScale, y: tileScale)
    return bPath24.copy(using: &t)!
}()
let tile1024CompoundSVG = roundedRectPathString(x: tileOrigin, y: tileOrigin, w: tileSize, h: tileSize, r: tileRx) + svgPath(from: bPath1024)

// DEV pill outline (Geist 800, no system font).
let devTextPath1024 = outlineGeist800("DEV", fontSize: 108, centerX: 512, baselineY: 884, tracking: 5)

// MARK: - Source SVG & Icon Composer Bundle

let markSVG = """
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
  <path fill="currentColor" fill-rule="evenodd" d="\(tile24CompoundSVG)"/>
</svg>
"""
write(Data(markSVG.utf8), to: "frontend/assets/fork/brand/mark.svg")

let logoSVG = """
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="bhq-sheen" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.07"/>
      <stop offset="0.5" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <rect x="100" y="100" width="824" height="824" rx="185" fill="#161615"/>
  <rect x="100" y="100" width="824" height="824" rx="185" fill="url(#bhq-sheen)"/>
  <path fill="#f4f3f1" fill-rule="evenodd" d="\(tile1024CompoundSVG)"/>
</svg>
"""
write(Data(logoSVG.utf8), to: "frontend/assets/fork/logo.svg")

// Icon Composer bundle layers (full-bleed 1024 canvas for macOS 26+ Liquid Glass).
// Icon Composer places the 1024 canvas inside the 824 icon body, so the 440px tile
// occupies 440/824 * 1024 = 546.8px centered on the 1024 canvas.
let glassTileSize: CGFloat = 1024 * (tileSize / 824)
let glassTileOrigin: CGFloat = (1024 - glassTileSize) / 2
let glassTileScale: CGFloat = glassTileSize / 24
let glassTileRx: CGFloat = 6 * glassTileScale
let bPathGlass: CGPath = {
    var t = CGAffineTransform(translationX: glassTileOrigin, y: glassTileOrigin).scaledBy(x: glassTileScale, y: glassTileScale)
    return bPath24.copy(using: &t)!
}()
let glassTileSVG = """
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <path fill="#f4f3f1" fill-rule="evenodd" d="\(roundedRectPathString(x: glassTileOrigin, y: glassTileOrigin, w: glassTileSize, h: glassTileSize, r: glassTileRx) + svgPath(from: bPathGlass))"/>
</svg>
"""
let glassBgSVG = """
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="bhq-glass-sheen" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.07"/>
      <stop offset="0.5" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <rect width="1024" height="1024" fill="url(#bhq-glass-sheen)"/>
</svg>
"""

write(Data(glassBgSVG.utf8), to: "frontend/assets/fork/brand/BuilderHQ.icon/Assets/background.svg")
write(Data(glassTileSVG.utf8), to: "frontend/assets/fork/brand/BuilderHQ.icon/Assets/tile.svg")

let iconJSON = """
{
  "fill" : {
    "solid" : "srgb:0.08627,0.08627,0.08235,1.00000"
  },
  "groups" : [
    {
      "layers" : [
        {
          "glass" : false,
          "image-name" : "background.svg",
          "name" : "Sheen"
        }
      ],
      "name" : "Background",
      "shadow" : {
        "kind" : "none",
        "opacity" : 0
      },
      "specular" : false,
      "translucency" : {
        "enabled" : false,
        "value" : 0
      }
    },
    {
      "layers" : [
        {
          "glass" : true,
          "image-name" : "tile.svg",
          "name" : "Tile"
        }
      ],
      "name" : "Tile",
      "shadow" : {
        "kind" : "neutral",
        "opacity" : 0.35
      },
      "specular" : true,
      "translucency" : {
        "enabled" : false,
        "value" : 0.5
      }
    }
  ],
  "supported-platforms" : {
    "circles" : [
      "watchOS"
    ],
    "squares" : "shared"
  }
}
"""
write(Data(iconJSON.utf8), to: "frontend/assets/fork/brand/BuilderHQ.icon/icon.json")

// Compile macOS 26+ Assets.car via xcrun actool (same caching stamp as upstream).
do {
    let inputs = ["icon.json", "Assets/background.svg", "Assets/tile.svg"]
    let digest = inputs.map { input in
        String(run("/usr/bin/shasum", ["-a", "256", iconBundle.appendingPathComponent(input).path]).prefix(64)) + "  " + input + "\n"
    }.joined()
    let stamp = forkAssets.appendingPathComponent("Assets.car.sha256")
    let car = forkAssets.appendingPathComponent("Assets.car")
    if (try? String(contentsOf: stamp, encoding: .utf8)) == digest && fm.fileExists(atPath: car.path) {
        print("kept frontend/assets/fork/Assets.car (BuilderHQ.icon unchanged)")
    } else {
        let compileInput = temporary("AppIcon.icon")
        try fm.copyItem(at: iconBundle, to: compileInput)
        let compiled = temporary("compiled")
        try fm.createDirectory(at: compiled, withIntermediateDirectories: true)
        run("/usr/bin/xcrun", [
            "actool", compileInput.path,
            "--compile", compiled.path,
            "--output-format", "human-readable-text",
            "--notices", "--warnings",
            "--output-partial-info-plist", temporary("partial.plist").path,
            "--app-icon", "AppIcon",
            "--include-all-app-icons",
            "--enable-on-demand-resources", "NO",
            "--development-region", "en",
            "--target-device", "mac",
            "--minimum-deployment-target", "26.0",
            "--platform", "macosx",
        ])
        write(try Data(contentsOf: compiled.appendingPathComponent("Assets.car")), to: "frontend/assets/fork/Assets.car")
        write(Data(digest.utf8), to: "frontend/assets/fork/Assets.car.sha256")
    }
}

// MARK: - Raster Drawing (exact Ink geometry)

func canvas(_ width: Int, _ height: Int) -> CGContext {
    let ctx = CGContext(
        data: nil,
        width: width,
        height: height,
        bitsPerComponent: 8,
        bytesPerRow: width * 4,
        space: sRGB,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    )!
    ctx.interpolationQuality = .high
    ctx.setAllowsAntialiasing(true)
    ctx.setShouldAntialias(true)
    return ctx
}

func rgb(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1) -> CGColor {
    CGColor(colorSpace: sRGB, components: [r / 255, g / 255, b / 255, a])!
}

/// Converts a CGPath in top-left SVG coordinates (y down) on a 1024 canvas
/// into CoreGraphics bottom-left coordinates (y up).
func flip1024(_ path: CGPath) -> CGPath {
    var t = CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: 0, ty: 1024)
    return path.copy(using: &t)!
}

func resized(_ image: CGImage, _ width: Int, _ height: Int) -> CGImage {
    var current = image
    while current.width >= width * 4 && current.height >= height * 4 {
        let ctx = canvas(current.width / 2, current.height / 2)
        ctx.draw(current, in: CGRect(x: 0, y: 0, width: ctx.width, height: ctx.height))
        current = ctx.makeImage()!
    }
    let ctx = canvas(width, height)
    ctx.draw(current, in: CGRect(x: 0, y: 0, width: width, height: height))
    return ctx.makeImage()!
}

func png(_ image: CGImage) -> Data {
    let data = NSMutableData()
    let dest = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(dest, image, nil)
    CGImageDestinationFinalize(dest)
    return data as Data
}

func ico(_ images: [CGImage]) -> Data {
    var header = Data([0, 0, 1, 0, UInt8(images.count), 0])
    var body = Data()
    let offset = 6 + 16 * images.count
    for img in images {
        let data = png(img)
        var entry = Data([UInt8(img.width % 256), UInt8(img.height % 256), 0, 0, 1, 0, 32, 0])
        withUnsafeBytes(of: UInt32(data.count).littleEndian) { entry.append(contentsOf: $0) }
        withUnsafeBytes(of: UInt32(offset + body.count).littleEndian) { entry.append(contentsOf: $0) }
        header.append(entry)
        body.append(data)
    }
    return header + body
}

func renderInkIcon(withDevBadge: Bool) -> CGImage {
    let ctx = canvas(1024, 1024)

    // Squircle #161615 at x=100, y=100, size=824, rx=185.
    let squircleRect = CGRect(x: 100, y: 100, width: 824, height: 824)
    let squirclePath = CGPath(roundedRect: squircleRect, cornerWidth: 185, cornerHeight: 185, transform: nil)
    ctx.saveGState()
    ctx.addPath(squirclePath)
    ctx.setFillColor(rgb(0x16, 0x16, 0x15))
    ctx.fillPath()

    // Faint top sheen: #ffffff opacity 0.07 at top (y=924 in CG) -> 0 at midpoint (y=512 in CG).
    ctx.addPath(squirclePath)
    ctx.clip()
    let sheenGrad = CGGradient(
        colorsSpace: sRGB,
        colors: [rgb(255, 255, 255, 0.07), rgb(255, 255, 255, 0.0)] as CFArray,
        locations: [0.0, 1.0]
    )!
    ctx.drawLinearGradient(
        sheenGrad,
        start: CGPoint(x: 512, y: 924),
        end: CGPoint(x: 512, y: 512),
        options: []
    )
    ctx.restoreGState()

    // Tile #f4f3f1, 440px centered, rx=110, with Geist 800 "B" cut out (even-odd).
    let tileCompound = CGMutablePath()
    tileCompound.addRoundedRect(
        in: CGRect(x: tileOrigin, y: tileOrigin, width: tileSize, height: tileSize),
        cornerWidth: tileRx,
        cornerHeight: tileRx
    )
    tileCompound.addPath(flip1024(bPath1024))
    ctx.addPath(tileCompound)
    ctx.setFillColor(rgb(0xf4, 0xf3, 0xf1))
    ctx.fillPath(using: .evenOdd)

    if withDevBadge {
        // Orange DEV pill: x=302, y=772 (SVG top-down) -> y=1024-924=100 (CG bottom-up), 420x152, rx=34.
        let pillRect = CGRect(x: 302, y: 1024 - (772 + 152), width: 420, height: 152)
        let pillPath = CGPath(roundedRect: pillRect, cornerWidth: 34, cornerHeight: 34, transform: nil)
        ctx.addPath(pillPath)
        ctx.setFillColor(rgb(0xf5, 0x9f, 0x0b))
        ctx.fillPath()

        ctx.addPath(flip1024(devTextPath1024))
        ctx.setFillColor(rgb(0x1a, 0x12, 0x05))
        ctx.fillPath(using: .winding)
    }

    return ctx.makeImage()!
}

let desktop = renderInkIcon(withDevBadge: false)
write(png(desktop), to: "frontend/assets/fork/icon.png")

let iconset = temporary("icon.iconset")
try fm.createDirectory(at: iconset, withIntermediateDirectories: true)
for points in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let name = scale == 1 ? "icon_\(points)x\(points).png" : "icon_\(points)x\(points)@2x.png"
        try png(resized(desktop, points * scale, points * scale)).write(to: iconset.appendingPathComponent(name))
    }
}
run("/usr/bin/iconutil", ["-c", "icns", iconset.path, "-o", forkAssets.appendingPathComponent("icon.icns").path])
print("wrote frontend/assets/fork/icon.icns")

write(ico([16, 24, 32, 48, 64, 72, 96, 128, 256].map { resized(desktop, $0, $0) }), to: "frontend/assets/fork/icon.ico")

let devIcon = renderInkIcon(withDevBadge: true)
write(png(devIcon), to: "frontend/assets/fork/icon-dev.png")

// Monochrome menu bar template icons (tile with B cut out, plus awake coffee cup variant).
do {
    let ctx = canvas(1024, 1024)
    let tileCompound = CGMutablePath()
    let pad: CGFloat = 112
    let size: CGFloat = 1024 - pad * 2
    let sc: CGFloat = size / 24
    tileCompound.addRoundedRect(in: CGRect(x: pad, y: pad, width: size, height: size), cornerWidth: 6 * sc, cornerHeight: 6 * sc)
    var bTransform = CGAffineTransform(translationX: pad, y: pad).scaledBy(x: sc, y: sc)
    let bScaled = bPath24.copy(using: &bTransform)!
    tileCompound.addPath(flip1024(bScaled))
    ctx.addPath(tileCompound)
    ctx.setFillColor(rgb(0, 0, 0))
    ctx.fillPath(using: .evenOdd)
    let silhouetteFile = temporary("fork-silhouette.png")
    try png(ctx.makeImage()!).write(to: silhouetteFile)
    print(run("/usr/bin/xcrun", [
        "swift",
        root.appendingPathComponent("frontend/scripts/generate-awake-tray-icon.swift").path,
        forkAssets.path,
        silhouetteFile.path,
    ]), terminator: "")
    print("wrote frontend/assets/fork/tray*Template*.png")
}
