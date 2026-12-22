import AppKit
import WebKit

struct Profile: Codable {
    static let primary = Profile(id: UUID(uuidString: "00000000-0000-4000-8000-000000000001")!, name: "This Mac", origin: nil)
    let id: UUID
    var name: String
    let origin: URL?

    func directory(in root: URL) -> URL {
        id == Profile.primary.id ? root : root.appendingPathComponent("Profiles/" + id.uuidString)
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
    var selected: Profile { profiles.first { $0.id == current } ?? profiles[0] }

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

extension Desktop: WKScriptMessageHandler, NSMenuDelegate {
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
        for profile in catalog.profiles {
            let item = action(profile.name, #selector(selectProfile(_:)))
            item.representedObject = profile.id
            item.image = NSImage(systemSymbolName: profile.origin == nil ? "laptopcomputer" : "server.rack", accessibilityDescription: profile.origin?.host ?? "Local")
            item.toolTip = profile.origin?.absoluteString ?? "Local on this Mac"
            item.state = profile.id == current.id ? .on : .off
        }
        menu.addItem(.separator())
        _ = action("New Local Profile…", #selector(addLocal))
        _ = action("Connect to Server…", #selector(addServer))
        _ = action("Rename Profile…", #selector(renameProfile))
        if current.origin != nil {
            menu.addItem(.separator())
            _ = action("Sign Out This Device", #selector(signOut))
            _ = action("Forget Server…", #selector(forgetServer))
        }
    }

    // The page can request the native menu. It cannot enumerate profiles,
    // supply a server address or start a service.
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.body as? String == "show", let view = message.webView,
              view.window?.isKeyWindow == true, let url = view.url, allowed(url, in: view) else { return }
        let popup = NSMenu()
        menuNeedsUpdate(popup)
        popup.popUp(positioning: nil, at: NSEvent.mouseLocation, in: nil)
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
        guard let window = notification.object as? NSWindow, let id = windows[window], catalog.current != id else { return }
        var next = catalog
        next.current = id
        _ = saveProfiles(next)
    }
    @objc func selectProfile(_ item: NSMenuItem) {
        guard let profile = catalog.profiles.first(where: { $0.id == item.representedObject as? UUID }) else { return }
        activate(profile)
    }
    func activate(_ profile: Profile) {
        if let window = NSApp.orderedWindows.first(where: { windows[$0] == profile.id }) {
            window.makeKeyAndOrderFront(nil)
        } else { connect(profile) }
    }
    @objc func addLocal() { editProfile(remote: false) }
    @objc func addServer() { editProfile(remote: true) }
    @objc func renameProfile() { editProfile(remote: false, editing: catalog.selected) }

    func editProfile(remote: Bool, editing: Profile? = nil) {
        let alert = NSAlert()
        alert.messageText = editing != nil ? "Rename profile" : remote ? "Connect to a server" : "New local profile"
        let hint = editing != nil ? "Choose a name for this profile." : remote
            ? "Enter your private HTTPS address. Pair this Mac with a code from the host."
            : "Separate history, repositories and settings. Local profiles share this Mac’s command-line accounts."
        let name = NSTextField(string: editing?.name ?? "")
        name.placeholderString = "Profile name"
        name.setAccessibilityLabel("Profile name")
        let address = NSTextField(string: "")
        address.placeholderString = "https://your-private-host"
        address.setAccessibilityLabel("Server URL")
        let stack = NSStackView(views: remote ? [name, address] : [name])
        stack.orientation = .vertical
        stack.frame = NSRect(x: 0, y: 0, width: 330, height: remote ? 58 : 26)
        for field in remote ? [name,address] : [name] {
            field.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        }
        alert.accessoryView = stack
        alert.window.initialFirstResponder = name
        alert.informativeText = hint
        alert.addButton(withTitle: editing != nil ? "Save" : remote ? "Connect" : "Create")
        alert.addButton(withTitle: "Cancel")
        while alert.runModal() == .alertFirstButtonReturn {
            let label = name.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            guard (1...50).contains(label.count), !catalog.profiles.contains(where: { $0.id != editing?.id && $0.name.caseInsensitiveCompare(label) == .orderedSame }) else {
                alert.informativeText = "Choose a unique name up to 50 characters."
                continue
            }
            let origin = remote ? Profile.server(address.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)) : editing?.origin
            if remote && origin == nil {
                alert.informativeText = "Enter only the HTTPS server address, without a path, credentials or query."
                continue
            }
            var next = catalog
            if let editing, let index = next.profiles.firstIndex(where: { $0.id == editing.id }) {
                next.profiles[index].name = label
                guard saveProfiles(next) else { return }
                for (window, id) in windows where id == editing.id {
                    window.title = "Dispatch · " + label
                    if let view = window.contentView as? WKWebView {
                        let scripts = view.configuration.userContentController
                        scripts.removeAllUserScripts()
                        scripts.addUserScript(WKUserScript(source: profileScript(label), injectionTime: .atDocumentStart, forMainFrameOnly: true))
                        view.evaluateJavaScript(profileScript(label))
                    }
                }
            } else {
                let profile = Profile(id: UUID(), name: label, origin: origin)
                next.profiles.append(profile)
                if saveProfiles(next) { activate(profile) }
            }
            return
        }
    }
    @objc func signOut() {
        guard let origin = catalog.selected.origin, let view = NSApp.keyWindow?.contentView as? WKWebView,
              let url = view.url, allowed(url, in: view), url.host == origin.host else { return }
        view.evaluateJavaScript("(() => { const form = document.createElement('form'); form.method = 'post'; form.action = '/disconnect'; document.body.append(form); form.submit(); })()")
    }
    @objc func forgetServer() {
        let profile = catalog.selected
        guard profile.origin != nil else { return }
        let alert = NSAlert()
        alert.messageText = "Forget \(profile.name)?"
        alert.informativeText = "This removes the connection from this Mac. The server and its work keep running. Revoke the device on the server to end its access."
        alert.addButton(withTitle: "Cancel")
        alert.addButton(withTitle: "Forget Server").hasDestructiveAction = true
        guard alert.runModal() == .alertSecondButtonReturn else { return }
        var next = catalog
        next.profiles.removeAll { $0.id == profile.id }
        next.current = Profile.primary.id
        guard saveProfiles(next) else { return }
        for window in windows.filter({ $0.value == profile.id }).keys { window.close() }
        if let store = dataStores.removeValue(forKey: profile.id) {
            store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) {}
        }
        activate(catalog.selected)
    }
}
