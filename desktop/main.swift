import AppKit
import WebKit

extension NSWindow {
    var workspaceView: WKWebView? { contentView?.subviews.first as? WKWebView }
}

struct Endpoint: Decodable {
    let port: Int
    let token: String
    let pid: Int32
}

func place(_ variable: String, _ usual: String) -> URL {
    if let path = ProcessInfo.processInfo.environment[variable], !path.isEmpty { return URL(fileURLWithPath: path) }
    return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(usual)
}

// A checkout holds its own app. An installed app stands alone and uses the version its installation points at.
struct AppCopy {
    let root: URL
    let node: String?
    let build: Int?
    var resources: URL { root.appendingPathComponent("dist/Dispatch.app/Contents/Resources") }

    static func running() -> AppCopy {
        let files = FileManager.default, beside = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()
        let current = place("DISPATCH_APP_INSTALL", ".local/share/dispatch-app").appendingPathComponent("current")
        let root = (files.fileExists(atPath: beside.appendingPathComponent("src/server.mjs").path) ? beside : current).resolvingSymlinksInPath()
        let own = root.appendingPathComponent("node").resolvingSymlinksInPath()
        guard files.fileExists(atPath: root.appendingPathComponent("release.json").path) else {
            return AppCopy(root: root, node: Bundle.main.infoDictionary?["DispatchNodePath"] as? String, build: nil)
        }
        return AppCopy(root: root, node: own.path, build: Int(root.lastPathComponent))
    }
}

final class Desktop: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    let resources = Bundle.main.resourceURL!
    let directory = place("DISPATCH_DESKTOP_DATA", "Library/Application Support/LOLCODED/Dispatch")
    let copy = AppCopy.running()
    var savedCatalog = ProfileCatalog()
    // Read each time, because opening or moving a profile changes the list from its service.
    var catalog: ProfileCatalog {
        get { (try? ProfileCatalog.read(in: directory)) ?? savedCatalog }
        set { savedCatalog = newValue }
    }
    var endpoints = [UUID:Endpoint]()
    var dictations = [UUID:Dictation]()
    var windows = [NSWindow:UUID]()
    var panels = [NSWindow:ProfilePanel]()
    var hiddenViews = [NSWindow:[UUID:WKWebView]]()
    var dataStores = [UUID:WKWebsiteDataStore]()
    var starting = Set<UUID>()
    var unseen = Set<UUID>()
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
        try? ProfileFiles(root: directory).restore()
        do { catalog = try ProfileCatalog.read(in: directory) }
        catch { fail("Could not read the profile list. Your saved work has not been changed."); return }
        installProfiles(menu)
        NSApp.mainMenu = menu
        connect(catalog.selected)
        openDoor()
    }
    // Other devices reach this computer through its first service, also while that service's own profile is not open.
    func openDoor() {
        struct Reach: Decodable { let reach, address: String? }
        guard let data = try? Data(contentsOf: directory.appendingPathComponent("device.json")),
              let device = try? JSONDecoder().decode(Reach.self, from: data), device.reach == "on", device.address != nil else { return }
        connect(Profile.primary, visible: false)
    }
    func connect(_ profile: Profile, attempts: Int = 0, replacing window: NSWindow? = nil, visible: Bool = true) {
        if profile.origin != nil { openWindow(profile, replacing: window); return }
        let directory = profile.directory(in: self.directory)
        if attempts == 0 && !starting.insert(profile.id).inserted {
            if visible && unseen.contains(profile.id) { DispatchQueue.main.asyncAfter(deadline: .now()+0.1) { self.connect(profile, replacing: window) } }
            return
        }
        if attempts == 0 && !visible { unseen.insert(profile.id) }
        if let data = try? Data(contentsOf: directory.appendingPathComponent("desktop.json")),
           let info = try? JSONDecoder().decode(Endpoint.self, from: data), info.pid > 0, kill(info.pid,0) == 0 {
            starting.remove(profile.id)
            unseen.remove(profile.id)
            endpoints[profile.id] = info
            if quitting { if starting.isEmpty { finishQuit() } }
            else if visible { openWindow(profile, replacing: window) }
            return
        }
        if attempts == 0 {
            guard let node = copy.node, FileManager.default.isExecutableFile(atPath: node) else {
                fail(copy.build == nil ? "Rebuild Dispatch with an available Node executable." : "Its files are incomplete. Install Dispatch again.", profile)
                return
            }
            let service = Process()
            service.executableURL = URL(fileURLWithPath: "/bin/zsh")
            service.currentDirectoryURL = copy.root
            service.arguments = ["-lc", "exec \"$1\" src/server.mjs", "dispatch", node]
            var env = ProcessInfo.processInfo.environment
            env["DISPATCH_DATA_DIR"] = directory.path
            env["DISPATCH_DESKTOP"] = copy.resources.path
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
        DispatchQueue.main.asyncAfter(deadline: .now()+0.1) { self.connect(profile, attempts: attempts + 1, replacing: window, visible: visible) }
    }
    func fail(_ message: String, _ profile: Profile? = nil) {
        if let profile { starting.remove(profile.id); unseen.remove(profile.id) }
        if quitting { if starting.isEmpty { finishQuit() }; return }
        let alert = NSAlert()
        alert.messageText = "Dispatch could not start"
        alert.informativeText = message
        alert.runModal()
        if windows.isEmpty && endpoints.isEmpty {
            if profile != nil && profile?.id != Profile.primary.id { connect(catalog.selected) }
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
        var jobs: [String]? = nil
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
        if let jobs = activity.jobs, !jobs.isEmpty {
            alert.informativeText += " This keeps going in the background: " + jobs.prefix(3).joined(separator: ", ") + (jobs.count > 3 ? " and \(jobs.count - 3) more." : ".")
        }
        alert.addButton(withTitle: "Keep Running").keyEquivalent = "\u{1b}"
        alert.addButton(withTitle: "Quit Dispatch").hasDestructiveAction = true
        return alert.runModal() == .alertSecondButtonReturn
    }
    func quitServices() async -> Bool {
        // Check every local profile before stopping any. Other devices own their lifecycle.
        let known = Set(endpoints.values.map(\.pid))
        var services = catalog.profiles.filter { $0.origin == nil }.compactMap(runningService)
        var count = 0, working = false, jobs = [String]()
        do {
            for service in services {
                let state: Activity
                do { state = try await requestQuit(service, check: true) } catch {
                    if known.contains(service.pid) { throw error }
                    services.removeAll { $0.pid == service.pid }
                    continue
                }
                count += state.running
                working = working || state.working
                jobs += state.jobs ?? []
            }
            let busy = count > 0 || working
            if busy && !confirmQuit(Activity(running: count, working: working, jobs: jobs)) { return false }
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
    // After an update, the launcher looks here to see that the new version opened its window.
    func sayOpen() {
        struct Open: Encodable { let pid: Int32; let build: Int? }
        let file = directory.appendingPathComponent("app.json")
        guard let data = try? JSONEncoder().encode(Open(pid: getpid(), build: copy.build)) else { return }
        try? data.write(to: file, options: .atomic)
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
    }
    func openWindow(_ profile: Profile, replacing window: NSWindow?) {
        defer { sayOpen() }
        if let window {
            guard windows[window] != nil else { return }
            if let web = hiddenViews[window]?.removeValue(forKey: profile.id) {
                display(web, in: window, profile: profile)
                if !web.isLoading, web.url?.host == nil, let url = origin(profile) { web.load(URLRequest(url: url)) }
                return
            }
        }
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
            let existing = dictations[profile.id].flatMap { $0.port == endpoint.port ? $0 : nil }
            let dictation = existing ?? Dictation(port: endpoint.port)
            dictations[profile.id] = dictation
            config.userContentController.addScriptMessageHandler(dictation, contentWorld: .page, name: "dictation")
        }
        config.userContentController.add(self, name: "profiles")
        if profile.origin == nil { config.userContentController.add(self, name: "device") }
        config.userContentController.addUserScript(WKUserScript(source: profileScript(profile.name), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let web = makeWebView(config, profile, replacing: window)
        web.load(URLRequest(url: url))
    }
    func display(_ view: WKWebView, in window: NSWindow, profile: Profile) {
        closePanel(window)
        if let old = window.workspaceView, let id = windows[window] {
            dictation(old)?.cancel(old)
            old.removeFromSuperview()
            if catalog.profiles.contains(where: { $0.id == id }) { hiddenViews[window, default: [:]][id] = old }
        }
        window.title = "Dispatch · " + profile.name
        windows[window] = profile.id
        guard let container = window.contentView else { return }
        view.frame = container.bounds
        view.autoresizingMask = [.width, .height]
        container.addSubview(view)
        container.setAccessibilityChildren([view])
        window.makeFirstResponder(view)
        if window.isKeyWindow { rememberProfile(profile.id) }
    }
    func makeWebView(_ configuration: WKWebViewConfiguration, _ profile: Profile, replacing existing: NSWindow? = nil) -> WKWebView {
        let window = existing ?? NSWindow(contentRect:NSRect(x:0,y:0,width:1200,height:800),styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
        let view = WKWebView(frame:window.contentLayoutRect,configuration:configuration)
        view.navigationDelegate = self
        view.uiDelegate = self
        display(view, in: window, profile: profile)
        if existing != nil { return view }
        window.isReleasedWhenClosed = false
        window.center()
        NotificationCenter.default.addObserver(self, selector:#selector(focusProfile(_:)),name:NSWindow.didBecomeKeyNotification,object:window)
        NotificationCenter.default.addObserver(self, selector:#selector(closed(_:)),name:NSWindow.willCloseNotification,object:window)
        NotificationCenter.default.addObserver(self, selector:#selector(lostFocus(_:)),name:NSWindow.didResignKeyNotification,object:window)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps:true)
        return view
    }
    @objc func lostFocus(_ notification: Notification) {
        if let window = notification.object as? NSWindow, let view = window.workspaceView { dictation(view)?.lostFocus(view) }
    }
    @objc func closed(_ notification: Notification) {
        if let window = notification.object as? NSWindow, let view = window.workspaceView { dictation(view)?.cancel(view) }
        if let window = notification.object as? NSWindow {
            closePanel(window)
            hiddenViews.removeValue(forKey: window)
            windows.removeValue(forKey: window)
        }
    }
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { dictation(webView)?.cancel(webView) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { dictation(webView)?.cancel(webView) }
    func applicationShouldHandleReopen(_ sender:NSApplication, hasVisibleWindows flag:Bool)->Bool {
        if !flag {newWindow(nil)}
        return true
    }
    func profile(_ view: WKWebView) -> Profile? {
        guard let window = view.window, window.workspaceView === view, let id = windows[window] else { return nil }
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
    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
        // WebKit can replace a blocked address with a successful blank navigation.
        guard view.url?.absoluteString == "about:blank", profile(view)?.origin != nil,
              let window = view.window, panels[window] == nil else { return }
        showPanel(in: window, screen: "offline", problem: "Check the server address and port.")
    }
    func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard let current = profile(view), current.origin != nil, let window = view.window,
              (error as NSError).code != NSURLErrorCancelled || view.url?.host == nil else { return }
        showPanel(in: window, screen: "offline", problem: error.localizedDescription)
    }
    func webView(_ view: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        webView(view, didFailProvisionalNavigation: navigation, withError: error)
    }
    func webView(_ view:WKWebView, didReceive challenge:URLAuthenticationChallenge, completionHandler:@escaping(URLSession.AuthChallengeDisposition,URLCredential?)->Void) {
        let space = challenge.protectionSpace
        if let profile = profile(view), let endpoint = endpoints[profile.id], space.host == "127.0.0.1" && space.port == endpoint.port && space.authenticationMethod == NSURLAuthenticationMethodHTTPBasic && challenge.previousFailureCount == 0 {
            completionHandler(.useCredential,URLCredential(user:"desktop",password:endpoint.token,persistence:.forSession))
        } else {completionHandler(.performDefaultHandling,nil)}
    }
    func webView(_ view:WKWebView, decidePolicyFor action:WKNavigationAction, decisionHandler:@escaping(WKNavigationActionPolicy)->Void) {
        guard let url = action.request.url else {decisionHandler(.cancel);return}
        if let window = view.window, panels[window]?.web === view {
            decisionHandler(url.absoluteString == "about:blank" ? .allow : .cancel)
            return
        }
        if action.targetFrame?.isMainFrame != false && !allowed(url, in: view) {
            if ["https","http"].contains(url.scheme),action.navigationType == .linkActivated { NSWorkspace.shared.open(url) }
            decisionHandler(.cancel)
        } else {decisionHandler(.allow)}
    }
    func webView(_ view:WKWebView,createWebViewWith configuration:WKWebViewConfiguration,for action:WKNavigationAction,windowFeatures:WKWindowFeatures)->WKWebView? {
        guard let url = action.request.url, allowed(url, in: view), let profile = profile(view) else {return nil}
        return makeWebView(configuration, profile)
    }
    func webView(_ view: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard frame.isMainFrame, let page = view.url, allowed(page, in: view),
              let window = view.window, window.attachedSheet == nil else {
            completionHandler(nil)
            return
        }
        let picker = NSOpenPanel()
        picker.prompt = "Attach"
        picker.canChooseDirectories = false
        picker.canChooseFiles = true
        picker.allowsMultipleSelection = parameters.allowsMultipleSelection
        picker.beginSheetModal(for: window) { result in
            guard result == .OK, view.window === window, view.url == page, self.allowed(page, in: view) else {
                completionHandler(nil)
                return
            }
            completionHandler(picker.urls)
        }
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
