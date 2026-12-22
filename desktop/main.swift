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
    var catalog = ProfileCatalog()
    var endpoints = [UUID:Endpoint]()
    var dictations = [UUID:Dictation]()
    var windows = [NSWindow:UUID]()
    var dataStores = [UUID:WKWebsiteDataStore]()
    var starting = Set<UUID>()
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
        do { catalog = try ProfileCatalog.read(in: directory) }
        catch { fail("Could not read the profile list. Your saved work has not been changed."); return }
        installProfiles(menu)
        NSApp.mainMenu = menu
        connect(catalog.selected)
    }
    func connect(_ profile: Profile, attempts: Int = 0) {
        if profile.origin != nil { openWindow(profile); return }
        let directory = profile.directory(in: self.directory)
        if attempts == 0 && !starting.insert(profile.id).inserted { return }
        if let data = try? Data(contentsOf: directory.appendingPathComponent("desktop.json")),
           let info = try? JSONDecoder().decode(Endpoint.self, from: data), info.pid > 0, kill(info.pid,0) == 0 {
            starting.remove(profile.id)
            endpoints[profile.id] = info
            if quitting { if starting.isEmpty { finishQuit() } }
            else { openWindow(profile) }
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
            } catch { fail(error.localizedDescription, profile); return }
            do { try service.run() } catch { fail(error.localizedDescription, profile); return }
        }
        if attempts >= 100 { fail("Could not reach the local service. Check the desktop service log.", profile); return }
        DispatchQueue.main.asyncAfter(deadline: .now()+0.1) { self.connect(profile, attempts: attempts + 1) }
    }
    func fail(_ message: String, _ profile: Profile? = nil) {
        if let profile { starting.remove(profile.id) }
        if quitting { if starting.isEmpty { finishQuit() }; return }
        let alert = NSAlert()
        alert.messageText = "Dispatch could not start"
        alert.informativeText = message
        alert.runModal()
        if windows.isEmpty && endpoints.isEmpty {
            if profile != nil && profile?.id != Profile.primary.id { connect(catalog.profiles[0]) }
            else { NSApp.terminate(nil) }
        }
    }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if quitting { return .terminateLater }
        guard !endpoints.isEmpty || !starting.isEmpty else { return .terminateNow }
        quitting = true
        // If launch is still in progress, connect() completes the quit.
        if starting.isEmpty { finishQuit() }
        return .terminateLater
    }
    func finishQuit() {
        Task { @MainActor in
            let stopped = await quitServices()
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
    func quitServices() async -> Bool {
        // Check every local profile before stopping any. Remote hosts own their lifecycle.
        let services = endpoints.values.filter { kill($0.pid, 0) == 0 }
        var count = 0, working = false
        do {
            for service in services {
                let state = try await requestQuit(service, check: true)
                count += state.running
                working = working || state.working
            }
            let busy = count > 0 || working
            if busy && !confirmQuit(Activity(running: count, working: working)) { return false }
            for service in services {
                _ = try await requestQuit(service, check: false, confirmed: busy)
            }
            for _ in 0..<100 {
                if services.allSatisfy({ kill($0.pid, 0) != 0 && errno == ESRCH }) { return true }
                try await Task.sleep(nanoseconds: 50_000_000)
            }
        } catch {
            if services.allSatisfy({ kill($0.pid, 0) != 0 && errno == ESRCH }) { return true }
        }
        let alert = NSAlert()
        alert.messageText = "Dispatch couldn't confirm shutdown"
        alert.informativeText = "A local service may still be running. You can try quitting again or close just the app."
        alert.addButton(withTitle: "Cancel")
        alert.addButton(withTitle: "Quit App Only")
        return alert.runModal() == .alertSecondButtonReturn
    }
    func requestQuit(_ service: Endpoint, check: Bool, confirmed: Bool = false) async throws -> Activity {
        // The service can predate this app process. Authenticate to the
        // original endpoint instead of sending a signal to a saved PID.
        var request = URLRequest(url: URL(string: "http://127.0.0.1:\(service.port)/api/desktop/quit")!)
        request.httpMethod = "POST"
        request.timeoutInterval = 30
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer " + service.token, forHTTPHeaderField: "Authorization")
        // Older services require confirmed and must reject a preflight without quitting.
        request.httpBody = try JSONEncoder().encode(check ? ["check": true] : ["confirmed": confirmed])
        let (data, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return check ? try JSONDecoder().decode(Activity.self, from: data) : Activity(running: 0, working: false)
    }
    @objc func newWindow(_ sender: Any?) { connect(catalog.selected) }
    func openWindow(_ profile: Profile) {
        guard let url = origin(profile) else { return }
        let config = WKWebViewConfiguration()
        if profile.id != Profile.primary.id {
            if dataStores[profile.id] == nil {
                if #available(macOS 14.0, *) { dataStores[profile.id] = WKWebsiteDataStore(forIdentifier: profile.id) }
                else { dataStores[profile.id] = .nonPersistent() }
            }
            config.websiteDataStore = dataStores[profile.id]!
        }
        if let endpoint = endpoints[profile.id] {
            let dictation = dictations[profile.id] ?? Dictation(port: endpoint.port)
            dictations[profile.id] = dictation
            config.userContentController.addScriptMessageHandler(dictation, contentWorld: .page, name: "dictation")
        }
        config.userContentController.add(self, name: "profiles")
        config.userContentController.addUserScript(WKUserScript(source: profileScript(profile.name), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let web = makeWebView(config, profile)
        web.load(URLRequest(url: url))
    }
    func makeWebView(_ configuration: WKWebViewConfiguration, _ profile: Profile) -> WKWebView {
        let window = NSWindow(contentRect:NSRect(x:0,y:0,width:1200,height:800),styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
        let view = WKWebView(frame:window.contentLayoutRect,configuration:configuration)
        view.navigationDelegate = self
        view.uiDelegate = self
        window.title = "Dispatch · " + profile.name
        window.contentView = view
        window.isReleasedWhenClosed = false
        window.center()
        windows[window] = profile.id
        NotificationCenter.default.addObserver(self, selector:#selector(focusProfile(_:)),name:NSWindow.didBecomeKeyNotification,object:window)
        NotificationCenter.default.addObserver(self, selector:#selector(closed(_:)),name:NSWindow.willCloseNotification,object:window)
        NotificationCenter.default.addObserver(self, selector:#selector(lostFocus(_:)),name:NSWindow.didResignKeyNotification,object:window)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        return view
    }
    @objc func lostFocus(_ notification: Notification) {
        if let window = notification.object as? NSWindow, let view = window.contentView as? WKWebView { dictation(view)?.lostFocus(view) }
    }
    @objc func closed(_ notification: Notification) {
        if let window = notification.object as? NSWindow, let view = window.contentView as? WKWebView { dictation(view)?.cancel(view) }
        if let window = notification.object as? NSWindow { windows.removeValue(forKey: window) }
    }
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { dictation(webView)?.cancel(webView) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { dictation(webView)?.cancel(webView) }
    func applicationShouldHandleReopen(_ sender:NSApplication, hasVisibleWindows flag:Bool)->Bool {
        if !flag {newWindow(nil)}
        return true
    }
    func profile(_ view: WKWebView) -> Profile? {
        guard let window = view.window, let id = windows[window] else { return nil }
        return catalog.profiles.first { $0.id == id }
    }
    func dictation(_ view: WKWebView) -> Dictation? {
        guard let profile = profile(view) else { return nil }
        return dictations[profile.id]
    }
    func origin(_ profile: Profile) -> URL? {
        if let remote = profile.origin { return remote }
        guard let service = endpoints[profile.id] else { return nil }
        return URL(string: "http://127.0.0.1:\(service.port)/")
    }
    func allowed(_ url: URL, in view: WKWebView) -> Bool {
        guard let profile = profile(view), let address = origin(profile) else { return false }
        return url.scheme == address.scheme && url.host == address.host && (url.port ?? 443) == (address.port ?? 443) &&
            url.user == nil && url.password == nil
    }
    func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard (error as NSError).code != NSURLErrorCancelled, let current = profile(view), current.origin != nil,
              let window = view.window else { return }
        let alert = NSAlert()
        alert.messageText = "Cannot connect to " + current.name
        alert.informativeText = error.localizedDescription + " Check your private network or choose another profile."
        alert.addButton(withTitle: "Retry")
        alert.addButton(withTitle: "This Mac")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) { response in
            if response == .alertFirstButtonReturn { view.load(URLRequest(url: current.origin!)) }
            if response == .alertSecondButtonReturn { window.close(); self.activate(self.catalog.profiles[0]) }
        }
    }
    func webView(_ view:WKWebView, didReceive challenge:URLAuthenticationChallenge, completionHandler:@escaping(URLSession.AuthChallengeDisposition,URLCredential?)->Void) {
        let space = challenge.protectionSpace
        if let profile = profile(view), let endpoint = endpoints[profile.id], space.host == "127.0.0.1" && space.port == endpoint.port && space.authenticationMethod == NSURLAuthenticationMethodHTTPBasic && challenge.previousFailureCount == 0 {
            completionHandler(.useCredential,URLCredential(user:"desktop",password:endpoint.token,persistence:.forSession))
        } else {completionHandler(.performDefaultHandling,nil)}
    }
    func webView(_ view:WKWebView, decidePolicyFor action:WKNavigationAction, decisionHandler:@escaping(WKNavigationActionPolicy)->Void) {
        guard let url = action.request.url else {decisionHandler(.cancel);return}
        if action.targetFrame?.isMainFrame != false && !allowed(url, in: view) {
            if ["https","http"].contains(url.scheme),action.navigationType == .linkActivated { NSWorkspace.shared.open(url) }
            decisionHandler(.cancel)
        } else {decisionHandler(.allow)}
    }
    func webView(_ view:WKWebView,createWebViewWith configuration:WKWebViewConfiguration,for action:WKNavigationAction,windowFeatures:WKWindowFeatures)->WKWebView? {
        guard let url = action.request.url, allowed(url, in: view), let profile = profile(view) else {return nil}
        return makeWebView(configuration, profile)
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
