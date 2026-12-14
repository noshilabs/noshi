// crash-ui — one page as noshi's engine draws it on a Mac (WKWebView, the system's WebKit), saved as a PNG, without
// opening noshi or touching the screen: the page loads in a window off screen and is snapshotted after a wait. For
// checking inscribed pages (an /content/<id> on a mirror) against another engine. First paint only: nothing is clicked or typed. Read a page before
// pointing this at it: it runs the page's scripts, outside noshi's sandboxed frame and CSP.
//
//   swift tools/webkit-shot.swift <url> <out.png> [seconds to wait, 6]

import AppKit
import WebKit

let args = CommandLine.arguments
guard args.count >= 3, let url = URL(string: args[1]) else {
  print("usage: webkit-shot <url> <out.png> [seconds]")
  exit(2)
}
let out = args[2]
let wait = args.count > 3 ? Double(args[3]) ?? 6 : 6

let app = NSApplication.shared
// no Dock icon and never in front
app.setActivationPolicy(.prohibited)
let web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1584, height: 1270))
let window = NSWindow(contentRect: web.frame, styleMask: [.borderless], backing: .buffered, defer: false)
window.contentView = web
window.setFrameOrigin(NSPoint(x: -4000, y: -4000))
window.orderBack(nil)
web.load(URLRequest(url: url))
DispatchQueue.main.asyncAfter(deadline: .now() + wait) {
  web.takeSnapshot(with: nil) { image, error in
    guard let image, let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
      let png = rep.representation(using: .png, properties: [:]),
      (try? png.write(to: URL(fileURLWithPath: out))) != nil
    else {
      print("failed", error.map { "\($0)" } ?? "")
      exit(1)
    }
    print("saved", out)
    exit(0)
  }
}
app.run()
