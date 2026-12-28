import AppKit
import WebKit

struct Profile: Codable {
    static let primary = Profile(id: UUID(uuidString: "00000000-0000-4000-8000-000000000001")!, name: "Personal", origin: nil)
    let id: UUID
    var name: String
    let origin: URL?
    var hidden: Bool? = nil
    var key: String { id.uuidString.lowercased() }
    var listed: Bool { origin == nil && hidden != true }

    func directory(in root: URL) -> URL {
        id == Profile.primary.id ? root : root.appendingPathComponent("Profiles/" + key)
    }
    static func server(_ address: String) -> URL? {
        guard let parts = URLComponents(string: address), parts.scheme == "https", let host = parts.host, !host.isEmpty,
              parts.user == nil, parts.password == nil, parts.query == nil, parts.fragment == nil,
              ["", "/"].contains(parts.path), (1...65535).contains(parts.port ?? 443) else { return nil }
        return parts.url
    }
}

struct ProfileCatalog: Codable {
    var profiles = [Profile.primary]
    var current = Profile.primary.id
    var local: [Profile] { profiles.filter(\.listed) }
    var selected: Profile { local.first { $0.id == current } ?? local.first ?? profiles[0] }

    func save(in directory: URL) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try JSONEncoder().encode(self).write(to: directory.appendingPathComponent("profiles.json"), options: .atomic)
    }
    static func read(in directory: URL) throws -> Self {
        let file = directory.appendingPathComponent("profiles.json")
        if !FileManager.default.fileExists(atPath: file.path) { return Self() }
        let catalog = try JSONDecoder().decode(Self.self, from: Data(contentsOf: file))
        guard catalog.profiles.first?.id == Profile.primary.id, catalog.profiles.first?.origin == nil,
              Set(catalog.profiles.map(\.id)).count == catalog.profiles.count,
              catalog.profiles.allSatisfy({ $0.origin == nil || Profile.server($0.origin!.absoluteString) != nil })
              else { throw CocoaError(.fileReadCorruptFile) }
        return catalog
    }
}

// The profile list lives in a bundled page isolated from connected servers.
final class ProfilePanel: NSView {
    let web: WKWebView
    var height: CGFloat = 240 { didSet { needsLayout = true } }
    var dismiss: (() -> Void)?

    init(frame: NSRect, configuration: WKWebViewConfiguration) {
        web = WKWebView(frame: .zero, configuration: configuration)
        super.init(frame: frame)
        autoresizingMask = [.width, .height]
        wantsLayer = true
        layer?.backgroundColor = NSColor.black.withAlphaComponent(0.38).cgColor
        web.wantsLayer = true
        web.alphaValue = 0
        web.layer?.cornerRadius = 16
        web.layer?.masksToBounds = true
        addSubview(web)
        needsLayout = true
    }
    required init?(coder: NSCoder) { fatalError() }
    override func layout() {
        super.layout()
        let w = max(1, min(398, bounds.width - 28)), h = max(1, min(height, bounds.height - 28))
        web.frame = NSRect(x: (bounds.width - w)/2, y: (bounds.height - h)/2, width: w, height: h).integral
    }
    override func mouseDown(with event: NSEvent) { dismiss?() }
    override func cancelOperation(_ sender: Any?) { dismiss?() }
}

extension Desktop: WKScriptMessageHandler, WKScriptMessageHandlerWithReply, NSMenuDelegate {
    func installProfiles(_ menu: NSMenu) {
        let profiles = NSMenu(title: "Profiles")
        profiles.delegate = self
        menu.addItem(withTitle: "Profiles", action: nil, keyEquivalent: "").submenu = profiles
        menuNeedsUpdate(profiles)
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        let current = catalog.selected
        menu.removeAllItems()
        func action(_ title: String, _ selector: Selector) -> NSMenuItem {
            let item = menu.addItem(withTitle: title, action: selector, keyEquivalent: "")
            item.target = self
            return item
        }
        for profile in catalog.local {
            let item = action(profile.name, #selector(selectProfile(_:)))
            item.representedObject = profile.id
            item.image = NSImage(systemSymbolName: "person.crop.circle", accessibilityDescription: nil)
            item.toolTip = keptOn(profile)?.host.map { "Kept on " + $0 } ?? "Kept on this computer"
            item.state = profile.id == current.id ? .on : .off
        }
        menu.addItem(.separator())
        _ = action("New Profile…", #selector(addLocal))
        _ = action("Rename or Delete Profiles…", #selector(manageProfiles))
        if let window = NSApp.keyWindow, let view = window.workspaceView, profile(view)?.origin != nil {
            menu.addItem(.separator())
            _ = action("Sign Out of This Device", #selector(signOut))
        }
    }

    // A workspace may only ask to show the switcher. All privileged messages
    // come from the separate, bundled panel, even when a remote server is open.
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let view = message.webView,
              let window = view.window, window.isKeyWindow, let url = view.url, allowed(url, in: view) else { return }
        if message.name == "profiles", message.body as? String == "show" { showPanel(in: window) }
        if message.name == "profiles", profile(view)?.origin == nil, let data = message.body as? [String:Any], let opened = data["open"] as? String,
           let selected = chosen(["id": opened]) { activate(selected, in: window); renamed(selected) }
        if message.name == "device", profile(view)?.origin == nil, let data = message.body as? [String:Any] { device(data, in: window) }
    }
    func closePanel(_ window: NSWindow) {
        guard let panel = panels.removeValue(forKey: window) else { return }
        panel.removeFromSuperview()
        if let owner = window.workspaceView {
            window.contentView?.setAccessibilityChildren([owner])
            window.makeFirstResponder(owner)
        }
    }
    func dismissPanel(_ window: NSWindow) {
        closePanel(window)
        if let owner = window.workspaceView, profile(owner)?.origin != nil, owner.url?.host == nil {
            activate(catalog.selected, in: window)
        }
    }
    func showPanel(in window: NSWindow, screen: String = "list", problem: String = "", target: Profile? = nil) {
        guard let owner = window.workspaceView, let profile = profile(owner) else { return }
        closePanel(window)
        let folder = copy.root.appendingPathComponent("dist/panel")
        guard let css = try? String(contentsOf: folder.appendingPathComponent("panel.css"), encoding: .utf8),
              let script = try? String(contentsOf: folder.appendingPathComponent("panel.js"), encoding: .utf8) else {
            fail("Rebuild Dispatch to restore the profile interface.")
            return
        }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "panel")
        let panel = ProfilePanel(frame: owner.bounds, configuration: config)
        panels[window] = panel
        panel.dismiss = { [weak self, weak window] in if let window { self?.dismissPanel(window) } }
        window.contentView?.addSubview(panel)
        window.contentView?.setAccessibilityChildren([panel.web])
        window.makeFirstResponder(panel.web)
        dictation(owner)?.cancel(owner)
        owner.evaluateJavaScript("document.documentElement.dataset.theme") { [weak self, weak window] value, _ in
            guard let self, let window, self.panels[window] === panel else { return }
            let dark = (value as? String).map { $0 == "dark" } ?? (window.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua)
            Task { @MainActor in
                var state: [String:Any] = ["profiles": await self.panelRows(), "current": profile.key, "screen": screen, "problem": problem, "dark": dark]
                guard self.panels[window] === panel else { return }
                if let target { state["target"] = self.row(target) }
                if let origin = profile.origin { state["onDevice"] = ["name": profile.name, "host": origin.host ?? ""] }
                self.fill(panel, state: state, css: css, script: script)
            }
        }
    }
    func row(_ profile: Profile) -> [String:Any] { ["id": profile.key, "name": profile.name] }

    // A profile's service knows which devices are online. Without one, the profiles on this computer are still listed.
    @MainActor func panelRows() async -> [[String:Any]] {
        if let service = runningService(catalog.selected), let data = try? await ask(service, "/api/devices/panel"),
           let rows = (try? JSONSerialization.jsonObject(with: data)) as? [[String:Any]] { return rows }
        return catalog.local.map(row)
    }
    func fill(_ panel: ProfilePanel, state: [String:Any], css: String, script: String) {
        let json = String(decoding: try! JSONSerialization.data(withJSONObject: state), as: UTF8.self)
        panel.web.configuration.userContentController.addUserScript(WKUserScript(source: "window.panelState = " + json, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        panel.web.navigationDelegate = self
        panel.web.configuration.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        panel.web.loadHTMLString("""
            <!doctype html><html lang="en"><meta charset="utf-8">
            <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
            <title>dispatch profiles</title><style>\(css)</style><body><div id="root"></div></body></html>
            """, baseURL: nil)
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, let view = message.webView, let window = view.window,
              let panel = panels[window], panel.web === view,
              let data = message.body as? [String:Any], let action = data["action"] as? String,
              let owner = window.workspaceView, let current = profile(owner) else {
            reply(nil, "Open Profiles to continue."); return
        }
        if action == "resize", let size = data["height"] as? Int {
            panel.height = CGFloat(max(size, 100))
            view.alphaValue = 1
            reply(true, nil); return
        }
        guard window.isKeyWindow, !quitting else { reply(nil, "Focus this window and try again."); return }
        func finish() { reply(true, nil); closePanel(window) }
        switch action {
        case "close": reply(true, nil); dismissPanel(window)
        case "select":
            Task { @MainActor in
                do {
                    let selected = try await select(data)
                    finish()
                    activate(selected, in: window)
                    renamed(selected)
                } catch { reply(nil, error.localizedDescription) }
            }
        case "retry":
            finish()
            if let address = current.origin { owner.load(URLRequest(url: address)) }
        case "signout":
            finish()
            signOut()
        case "settings":
            finish()
            if current.origin == nil, let address = origin(current) { owner.load(URLRequest(url: address.appendingPathComponent("setup/profiles"))) }
        case "report":
            guard let item = chosen(data) else { reply(nil, "Reopen Profiles and try again."); return }
            Task { @MainActor in
                do { reply(try JSONSerialization.jsonObject(with: await removalReport(item)), nil) }
                catch { reply(nil, error.localizedDescription) }
            }
        case "delete":
            guard let item = chosen(data) else { reply(nil, "Reopen Profiles and try again."); return }
            finish()
            Task { @MainActor in await delete(item, in: window, erase: data["erase"] as? Bool == true, permanent: data["permanent"] as? Bool == true) }
        case "local", "rename":
            let label = (data["name"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let rename = action == "rename", subject = chosen(data) ?? current
            guard !rename || subject.listed else { reply(nil, "Reopen Profiles and try again."); return }
            guard (1...50).contains(label.count), !catalog.local.contains(where: {
                (!rename || $0.id != subject.id) && $0.name.caseInsensitiveCompare(label) == .orderedSame
            }) else { reply(nil, "Choose a unique profile name up to 50 characters."); return }
            var next = catalog
            if rename, let index = next.profiles.firstIndex(where: { $0.id == subject.id }) {
                next.profiles[index].name = label
            } else {
                next.profiles.append(Profile(id: UUID(), name: label, origin: nil))
            }
            do { try next.save(in: directory); catalog = next }
            catch { reply(nil, error.localizedDescription); return }
            finish()
            if rename {
                renamed(subject)
            } else if let added = next.profiles.last { activate(added, in: window) }
        default: reply(nil, "Unknown profile action.")
        }
    }
    func renamed(_ profile: Profile) {
        guard let name = catalog.profiles.first(where: { $0.id == profile.id })?.name else { return }
        for (window, id) in windows {
            if id == profile.id { window.title = "Dispatch · " + name }
            guard let page = id == profile.id ? window.workspaceView : hiddenViews[window]?[profile.id] else { continue }
            let scripts = page.configuration.userContentController
            scripts.removeAllUserScripts()
            scripts.addUserScript(WKUserScript(source: profileScript(name), injectionTime: .atDocumentStart, forMainFrameOnly: true))
            page.evaluateJavaScript(profileScript(name))
        }
    }
    func profileScript(_ name: String) -> String {
        let quoted = String(decoding: try! JSONEncoder().encode(name), as: UTF8.self)
        return "window.dispatchProfile = " + quoted + "; window.dispatchEvent(new Event('dispatch-profile'));"
    }
    func saveProfiles(_ next: ProfileCatalog) -> Bool {
        do { try next.save(in: directory); catalog = next; return true }
        catch { NSAlert(error: error).runModal(); return false }
    }
    @objc func focusProfile(_ notification: Notification) {
        guard let window = notification.object as? NSWindow, let id = windows[window] else { return }
        rememberProfile(id)
    }
    func rememberProfile(_ id: UUID) {
        guard catalog.current != id, catalog.local.contains(where: { $0.id == id }) else { return }
        var next = catalog
        next.current = id
        _ = saveProfiles(next)
    }
    @objc func selectProfile(_ item: NSMenuItem) {
        guard let profile = catalog.profiles.first(where: { $0.id == item.representedObject as? UUID }) else { return }
        activate(profile, in: NSApp.keyWindow)
    }
    func activate(_ profile: Profile, in window: NSWindow?) {
        guard let window, windows[window] != nil else { connect(profile); return }
        closePanel(window)
        if windows[window] == profile.id {
            if let view = window.workspaceView, view.url?.host == nil, let url = profile.origin { view.load(URLRequest(url: url)) }
            return
        }
        connect(profile, replacing: window)
    }
    func editProfile(_ screen: String) {
        if let window = NSApp.keyWindow { showPanel(in: window, screen: screen) }
        else { connect(catalog.selected) }
    }
    @objc func addLocal() { editProfile("local") }
    @objc func manageProfiles() { editProfile("list") }
    @objc func signOut() {
        guard let view = NSApp.keyWindow?.workspaceView, let origin = profile(view)?.origin,
              let url = view.url, allowed(url, in: view), url.host == origin.host else { return }
        view.evaluateJavaScript("(() => { const form = document.createElement('form'); form.method = 'post'; form.action = '/disconnect'; document.body.append(form); form.submit(); })()")
    }
    func chosen(_ data: [String:Any]) -> Profile? { catalog.local.first { $0.key == (data["id"] as? String)?.lowercased() } }

    // A profile that is only on another device so far gets its copy here first.
    @MainActor func select(_ data: [String:Any]) async throws -> Profile {
        let parts = (data["id"] as? String ?? "").split(separator: "#").map(String.init)
        var id = data["id"] as? String ?? ""
        if parts.count == 2 {
            struct Opened: Decodable { let id: String }
            let answer = try await ask(try await service(of: catalog.selected), "/api/devices/open", body: ["origin": parts[0], "id": parts[1]])
            id = try JSONDecoder().decode(Opened.self, from: answer).id
        }
        guard let selected = chosen(["id": id]) else { throw RemovalFailure("Reopen Profiles and try again.") }
        return selected
    }

    // The device that keeps this profile, or nil when it is this computer.
    func keptOn(_ profile: Profile) -> URL? {
        struct Kept: Decodable { let origin: URL }
        return (try? Data(contentsOf: profile.directory(in: directory).appendingPathComponent("sync.json"))).flatMap { try? JSONDecoder().decode(Kept.self, from: $0) }?.origin
    }

    // Opens or forgets a server's own screen. It keeps its sign-in in an entry with an address, which is never listed as a profile.
    func device(_ data: [String:Any], in window: NSWindow) {
        if let address = data["forget"] as? String {
            guard let origin = URL(string: address) else { return }
            if let screen = catalog.profiles.first(where: { $0.origin?.host == origin.host && $0.origin?.port == origin.port && $0.origin != nil }) { forgetScreen(screen) }
            Task { @MainActor in await forgetCopies(of: origin, in: window) }
            return
        }
        guard let address = Profile.server(data["origin"] as? String ?? ""), let url = URL(string: data["url"] as? String ?? ""),
              url.scheme == "https", url.host == address.host, url.port == address.port, url.user == nil, url.password == nil else { return }
        let known = catalog.profiles.first { $0.origin?.host == address.host && $0.origin?.port == address.port }
        let screen = known ?? Profile(id: UUID(), name: String((data["name"] as? String ?? address.host ?? "Server").prefix(50)), origin: address)
        if known == nil {
            var next = catalog
            next.profiles.append(screen)
            guard saveProfiles(next) else { return }
        }
        activate(screen, in: window)
        let named = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.contains { $0.name == "show" } ?? false
        if let view = window.workspaceView, known == nil || named { view.load(URLRequest(url: url)) }
    }
    // The copies move to the trash. The device has the originals.
    @MainActor func forgetCopies(of origin: URL, in window: NSWindow) async {
        let copies = catalog.local.filter { keptOn($0)?.host == origin.host && keptOn($0)?.port == origin.port }
        if !copies.isEmpty && copies.count == catalog.local.count {
            var next = catalog
            let taken = Set(next.local.map { $0.name.lowercased() }), name = ["Personal", "Personal 2"].first { !taken.contains($0.lowercased()) } ?? "Personal " + String(UUID().uuidString.prefix(4))
            next.profiles.append(Profile(id: UUID(), name: name, origin: nil))
            guard saveProfiles(next) else { return }
        }
        for copy in copies { await delete(copy, in: window, erase: false, permanent: false) }
    }
    func forgetScreen(_ screen: Profile) {
        var next = catalog
        next.profiles.removeAll { $0.id == screen.id }
        if saveProfiles(next) { closePages(of: screen) }
    }
    func closePages(of profile: Profile) {
        for other in windows.filter({ $0.value == profile.id }).keys { other.close() }
        for key in windows.keys { hiddenViews[key]?.removeValue(forKey: profile.id) }
        dictations.removeValue(forKey: profile.id)
        dataStores.removeValue(forKey: profile.id)?.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) {}
    }
}
