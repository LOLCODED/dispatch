import AppKit

// ICNS lengths include the eight-byte record header.
func record(_ tag: String, _ payload: Data) -> Data {
    var length = UInt32(payload.count + 8).bigEndian
    return Data(tag.utf8) + withUnsafeBytes(of: &length) { Data($0) } + payload
}

// Finder expects planar ARGB for the two small 1x icons. Each row is a literal run.
func smallIcon(_ bitmap: NSBitmapImageRep) -> Data {
    let size = bitmap.pixelsWide
    var data = Data("ARGB".utf8)
    for component in [3, 0, 1, 2] {
        for y in 0..<size {
            data.append(UInt8(size - 1))
            for x in 0..<size {
                let color = bitmap.colorAt(x: x, y: y)!.usingColorSpace(.sRGB)!
                let channels = [color.redComponent, color.greenComponent, color.blueComponent, color.alphaComponent]
                data.append(UInt8(clamping: Int((channels[component] * 255).rounded())))
            }
        }
    }
    return data
}

guard let logo = NSImage(contentsOfFile: CommandLine.arguments[1]) else {
    fatalError("Could not load the Dispatch logo")
}
var icons = Data()
// Pixel sizes for each standard and Retina representation.
for (tag, pixels) in [("ic04", 16), ("ic05", 32), ("ic07", 128), ("ic08", 256), ("ic09", 512),
                      ("ic11", 32), ("ic12", 64), ("ic13", 256), ("ic14", 512), ("ic10", 1024)] {
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    let bounds = NSRect(x: 0, y: 0, width: pixels, height: pixels)
    // Keep the smallest arrow aligned to the pixel grid in list views.
    let inset: CGFloat = pixels == 16 ? 1 : CGFloat(pixels) * 0.1
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    // A dark edge keeps the lime tile distinct when macOS adapts the background.
    NSColor(srgbRed: 0.125, green: 0.153, blue: 0.094, alpha: 1).setFill()
    NSBezierPath(roundedRect: bounds.insetBy(dx: inset, dy: inset),
        xRadius: inset * 2, yRadius: inset * 2).fill()
    logo.draw(in: bounds.insetBy(dx: inset, dy: inset))
    NSGraphicsContext.restoreGraphicsState()
    let small = tag == "ic04" || tag == "ic05"
    icons.append(record(tag, small ? smallIcon(bitmap) : bitmap.representation(using: .png, properties: [:])!))
}
try record("icns", icons).write(to: URL(fileURLWithPath: CommandLine.arguments[2]), options: .atomic)
