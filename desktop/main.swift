import AppKit
import WebKit

struct Endpoint: Decodable {
    let port: Int
    let token: String
    let pid: Int32
}

final class Desktop: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    let resources = Bundle.main.resourceURL!
    let directory = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/LOLCODED/Dispatch")
    var endpoint: Endpoint!
    lazy var dictation = Dictation(port: endpoint.port)
    var windows = [NSWindow]()
    var attempts = 0
    var quitting = false
    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        for (name, actions) in [("Dispatch",[("Quit Dispatch","terminate:","q")]),("File",[("New Window","newWindow:","n"),("Close","performClose:","w")]),("Edit",[("Undo","undo:","z"),("Cut","cut:","x"),("Copy","copy:","c"),("Paste","paste:","v"),("Select All","selectAll:","a")])] {
            let sub = NSMenu(title: name)
            menu.addItem(withTitle: name, action: nil, keyEquivalent: "").submenu = sub
            for (title,selector,key) in actions {
                let item = sub.addItem(withTitle: title, action: NSSelectorFromString(selector), keyEquivalent: key)
                if key == "n" { item.target = self }
            }
        }
        NSApp.mainMenu = menu
        connect()
    }
    func connect() {
        if let data = try? Data(contentsOf: directory.appendingPathComponent("desktop.json")),
           let info = try? JSONDecoder().decode(Endpoint.self, from: data), info.pid > 0, kill(info.pid,0) == 0 {
            endpoint = info
            if quitting { finishQuit() } else { newWindow(nil) }
            return
        }
        if attempts == 0 {
            let service = Process()
            service.executableURL = URL(fileURLWithPath: "/bin/zsh")
            service.currentDirectoryURL = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()
            service.arguments = ["-lc", "exec \"$1/node\" src/server.mjs", "dispatch", resources.path]
            var env = ProcessInfo.processInfo.environment
            env["DISPATCH_DATA_DIR"] = directory.path
            env["DISPATCH_DESKTOP"] = resources.path
            env["PORT"] = "0"
            let home = FileManager.default.homeDirectoryForCurrentUser.path
            env["PATH"] = "\(home)/.local/bin:/opt/homebrew/bin:/usr/local/bin:" + (env["PATH"] ?? "/usr/bin:/bin")
            service.environment = env
            service.standardInput = FileHandle.nullDevice
            service.standardOutput = FileHandle.nullDevice
            do {
                try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
                let log = directory.appendingPathComponent("service.log")
                if !FileManager.default.fileExists(atPath:log.path) {
                    FileManager.default.createFile(atPath:log.path,contents:nil,attributes:[.posixPermissions:0o600])
                }
                let output = try FileHandle(forWritingTo:log)
                try output.seekToEnd()
                service.standardError = output
            } catch { fail(error.localizedDescription); return }
            do { try service.run() } catch { fail(error.localizedDescription); return }
        }
        attempts += 1
        if attempts > 100 { fail("Could not reach the local service. Check the Node installation and the desktop service log."); return }
        DispatchQueue.main.asyncAfter(deadline: .now()+0.1) { self.connect() }
    }
    func fail(_ message: String) {
        if quitting { NSApp.reply(toApplicationShouldTerminate: true); return }
        let alert = NSAlert()
        alert.messageText = "Dispatch could not start"
        alert.informativeText = message
        alert.runModal()
        NSApp.terminate(nil)
    }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if quitting { return .terminateLater }
        guard endpoint != nil || (1...100).contains(attempts) else { return .terminateNow }
        quitting = true
        // If launch is still in progress, connect() completes the quit.
        if endpoint != nil { finishQuit() }
        return .terminateLater
    }
    func finishQuit() {
        Task { @MainActor in
            let stopped = await quitService(endpoint)
            quitting = false
            NSApp.reply(toApplicationShouldTerminate: stopped)
        }
    }
    struct Activity: Decodable {
        let running: Int
        let working: Bool
    }
    func confirmQuit(_ activity: Activity) -> Bool {
        let alert = NSAlert()
        alert.messageText = "Quit Dispatch?"
        var effects = [String]()
        if activity.running > 0 {
            effects.append(activity.running == 1 ? "end 1 live terminal" : "end \(activity.running) live terminals")
        }
        if activity.working { effects.append("interrupt work in progress") }
        alert.informativeText = "Quitting will " + effects.joined(separator: " and ") + ". Unsaved work may be lost. Use ⌘W to close a window and keep work running."
        alert.addButton(withTitle: "Keep Running").keyEquivalent = "\u{1b}"
        alert.addButton(withTitle: "Quit Dispatch").hasDestructiveAction = true
        return alert.runModal() == .alertSecondButtonReturn
    }
    func quitService(_ service: Endpoint) async -> Bool {
        // The service can predate this app process. Authenticate to the
        // original endpoint instead of sending a signal to a saved PID.
        var request = URLRequest(url: URL(string: "http://127.0.0.1:\(service.port)/api/desktop/quit")!)
        request.httpMethod = "POST"
        request.timeoutInterval = 30
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer " + service.token, forHTTPHeaderField: "Authorization")
        for confirmed in [false, true] {
            if kill(service.pid, 0) != 0 && errno == ESRCH { return true }
            do {
                request.httpBody = try JSONEncoder().encode(["confirmed": confirmed])
                let (data, response) = try await URLSession.shared.data(for: request)
                let status = (response as? HTTPURLResponse)?.statusCode
                if status == 409 && !confirmed {
                    guard confirmQuit(try JSONDecoder().decode(Activity.self, from: data)) else { return false }
                    continue
                }
                if status == 200 {
                    // Wait for the last PTY and the service to exit before a relaunch.
                    for _ in 0..<100 {
                        if kill(service.pid, 0) != 0 && errno == ESRCH { return true }
                        try await Task.sleep(nanoseconds: 50_000_000)
                    }
                }
            } catch {
                if kill(service.pid, 0) != 0 && errno == ESRCH { return true }
            }
            break
        }
        let alert = NSAlert()
        alert.messageText = "Dispatch couldn't confirm shutdown"
        alert.informativeText = "The local service may still be running. You can try quitting again or close just the app."
        alert.addButton(withTitle: "Cancel")
        alert.addButton(withTitle: "Quit App Only")
        return alert.runModal() == .alertSecondButtonReturn
    }
    @objc func newWindow(_ sender: Any?) {
        guard endpoint != nil else { return }
        let config = WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(dictation, contentWorld: .page, name: "dictation")
        let web = makeWebView(config)
        web.load(URLRequest(url:URL(string:"http://127.0.0.1:\(endpoint.port)/")!))
    }
    func makeWebView(_ configuration: WKWebViewConfiguration) -> WKWebView {
        let window = NSWindow(contentRect:NSRect(x:0,y:0,width:1200,height:800),styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
        let view = WKWebView(frame:window.contentLayoutRect,configuration:configuration)
        view.navigationDelegate = self
        view.uiDelegate = self
        window.title = "Dispatch"
        window.contentView = view
        window.isReleasedWhenClosed = false
        window.center()
        windows.append(window)
        NotificationCenter.default.addObserver(self, selector:#selector(closed(_:)),name:NSWindow.willCloseNotification,object:window)
        NotificationCenter.default.addObserver(self, selector:#selector(lostFocus(_:)),name:NSWindow.didResignKeyNotification,object:window)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        return view
    }
    @objc func lostFocus(_ notification: Notification) {
        if let window = notification.object as? NSWindow, let view = window.contentView as? WKWebView { dictation.lostFocus(view) }
    }
    @objc func closed(_ notification: Notification) {
        if let window = notification.object as? NSWindow, let view = window.contentView as? WKWebView { dictation.cancel(view) }
        windows.removeAll { $0 === notification.object as? NSWindow }
    }
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { dictation.cancel(webView) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { dictation.cancel(webView) }
    func applicationShouldHandleReopen(_ sender:NSApplication, hasVisibleWindows flag:Bool)->Bool {
        if !flag {newWindow(nil)}
        return true
    }
    func local(_ url:URL)->Bool { url.scheme == "http" && url.host == "127.0.0.1" && url.port == endpoint.port }
    func webView(_ view:WKWebView, didReceive challenge:URLAuthenticationChallenge, completionHandler:@escaping(URLSession.AuthChallengeDisposition,URLCredential?)->Void) {
        let space = challenge.protectionSpace
        if space.host == "127.0.0.1" && space.port == endpoint.port && space.authenticationMethod == NSURLAuthenticationMethodHTTPBasic && challenge.previousFailureCount == 0 {
            completionHandler(.useCredential,URLCredential(user:"desktop",password:endpoint.token,persistence:.forSession))
        } else {completionHandler(.performDefaultHandling,nil)}
    }
    func webView(_ view:WKWebView, decidePolicyFor action:WKNavigationAction, decisionHandler:@escaping(WKNavigationActionPolicy)->Void) {
        guard let url = action.request.url else {decisionHandler(.cancel);return}
        if action.targetFrame?.isMainFrame != false && !local(url) {
            if ["https","http"].contains(url.scheme),action.navigationType == .linkActivated { NSWorkspace.shared.open(url) }
            decisionHandler(.cancel)
        } else {decisionHandler(.allow)}
    }
    func webView(_ view:WKWebView,createWebViewWith configuration:WKWebViewConfiguration,for action:WKNavigationAction,windowFeatures:WKWindowFeatures)->WKWebView? {
        guard let url = action.request.url,local(url) else {return nil}
        return makeWebView(configuration)
    }
    func webView(_ view:WKWebView,runJavaScriptConfirmPanelWithMessage message:String,initiatedByFrame frame:WKFrameInfo,completionHandler:@escaping(Bool)->Void){
        let alert=NSAlert()
        alert.messageText=message
        alert.addButton(withTitle:"Continue")
        alert.addButton(withTitle:"Cancel")
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }
}
let app = NSApplication.shared
let desktop = Desktop()
app.setActivationPolicy(.regular)
app.delegate = desktop
app.run()
