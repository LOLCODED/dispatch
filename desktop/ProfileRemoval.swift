import AppKit

struct RemovalReport: Decodable {
    struct Stored: Decodable { let origin: URL }
    let running, terminals: [String]
    let stored: Stored?

    var refusal: String? {
        let parts = [running.isEmpty ? nil : "Stop " + running.map { "“" + $0 + "”" }.joined(separator: ", "),
                     terminals.isEmpty ? nil : (terminals.count == 1 ? "Close the terminal " : "Close the terminals ") + terminals.joined(separator: ", ")].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: ". ") + " first."
    }
}

struct RemovalFailure: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

struct RemovalResult: Decodable { let left, erased: Bool }

// The first profile lives in the data folder itself, beside the list and the other profiles, so only its own files are set apart.
struct ProfileFiles {
    let root: URL
    private static let shared: Set<String> = ["Profiles", "profiles.json", "servers.json", "device.json", "device.db", "device.db-journal", "Moved profiles", "dispatch profile, deleted"]
    private var staging: URL { root.appendingPathComponent("dispatch profile, deleted") }
    private let files = FileManager.default

    init(root: URL) { self.root = root }

    func restore() throws {
        guard files.fileExists(atPath: staging.path) else { return }
        for name in try files.contentsOfDirectory(atPath: staging.path) where !files.fileExists(atPath: root.appendingPathComponent(name).path) {
            try files.moveItem(at: staging.appendingPathComponent(name), to: root.appendingPathComponent(name))
        }
        if try files.contentsOfDirectory(atPath: staging.path).isEmpty { try files.removeItem(at: staging) }
    }
    private func setApart() throws {
        try restore()
        try files.createDirectory(at: staging, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        for name in try files.contentsOfDirectory(atPath: root.path) where !Self.shared.contains(name) {
            try files.moveItem(at: root.appendingPathComponent(name), to: staging.appendingPathComponent(name))
        }
    }
    func discard(_ profile: Profile, permanent: Bool) throws {
        let first = profile.id == Profile.primary.id, folder = first ? staging : profile.directory(in: root)
        do {
            if first { try setApart() }
            guard files.fileExists(atPath: folder.path) else { return }
            if permanent { try files.removeItem(at: folder) } else { try files.trashItem(at: folder, resultingItemURL: nil) }
        } catch {
            if first { try? restore() }
            throw RemovalFailure(permanent ? "It could not be deleted: " + error.localizedDescription : "It could not be moved to the trash.")
        }
    }
}

extension Desktop {
    func runningService(_ profile: Profile) -> Endpoint? {
        let file = profile.directory(in: directory).appendingPathComponent("desktop.json")
        guard let data = try? Data(contentsOf: file), let info = try? JSONDecoder().decode(Endpoint.self, from: data), info.pid > 0, kill(info.pid, 0) == 0 else { return nil }
        return info
    }
    @MainActor func service(of profile: Profile) async throws -> Endpoint {
        if let info = runningService(profile) { return info }
        connect(profile, visible: false)
        for _ in 0..<150 {
            try await Task.sleep(nanoseconds: 100_000_000)
            if let info = runningService(profile) { return info }
        }
        throw RemovalFailure("Its local service did not start, so it cannot be checked.")
    }

    func ask(_ service: Endpoint, _ path: String, body: [String:Any]? = nil) async throws -> Data {
        var request = URLRequest(url: URL(string: "http://127.0.0.1:\(service.port)" + path)!)
        request.timeoutInterval = 60
        request.setValue("Basic " + Data("desktop:\(service.token)".utf8).base64EncodedString(), forHTTPHeaderField: "Authorization")
        if let body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw RemovalFailure("The profile’s service did not answer.") }
        return data
    }

    @MainActor func removalReport(_ profile: Profile) async throws -> Data { try await ask(try await service(of: profile), "/api/devices/removal") }

    @MainActor func delete(_ profile: Profile, in window: NSWindow, erase: Bool, permanent: Bool) async {
        guard let next = catalog.local.first(where: { $0.id != profile.id }) else {
            showPanel(in: window, screen: "not-deleted", problem: "This is your only profile. Add another one before deleting it.", target: profile); return
        }
        if windows[window] == profile.id { activate(next, in: window) }
        do {
            let message = try await retire(profile, erase: erase, permanent: permanent)
            closePages(of: profile)
            try ProfileFiles(root: directory).discard(profile, permanent: permanent)
            try drop(profile, next: next)
            openDoor()
            showPanel(in: window, screen: "deleted", problem: message, target: profile)
        } catch { showPanel(in: window, screen: "not-deleted", problem: error.localizedDescription, target: profile) }
    }

    // The entry of the first profile stays, hidden, because older versions insist on finding it.
    @MainActor func drop(_ profile: Profile, next: Profile) throws {
        var list = catalog
        if profile.id == Profile.primary.id { list.profiles[0].hidden = true } else { list.profiles.removeAll { $0.id == profile.id } }
        if list.current == profile.id { list.current = next.id }
        try list.save(in: directory)
        catalog = list
    }

    @MainActor func retire(_ profile: Profile, erase: Bool, permanent: Bool) async throws -> String {
        let service = try await self.service(of: profile), report = try JSONDecoder().decode(RemovalReport.self, from: try await ask(service, "/api/devices/removal"))
        if let refusal = report.refusal { throw RemovalFailure(refusal) }
        var result = RemovalResult(left: true, erased: false)
        if report.stored != nil { result = try JSONDecoder().decode(RemovalResult.self, from: try await ask(service, "/api/shared/disconnect", body: ["erase": erase, "force": true])) }
        let state = try await requestQuit(service, check: true)
        guard state.running == 0, !state.working else { throw RemovalFailure("Something in this profile is still running. Stop it, then try again.") }
        _ = try await requestQuit(service, check: false)
        for _ in 0..<100 where kill(service.pid, 0) == 0 { try await Task.sleep(nanoseconds: 50_000_000) }
        guard kill(service.pid, 0) != 0 else { throw RemovalFailure("Its local service did not stop. Try again.") }
        endpoints.removeValue(forKey: profile.id)
        return outcome(profile.name, report.stored?.origin.host, result, erase: erase, permanent: permanent)
    }

    func outcome(_ name: String, _ host: String?, _ result: RemovalResult, erase: Bool, permanent: Bool) -> String {
        var parts = [name + (permanent ? " was deleted for good." : " was moved to the trash.")]
        guard let host else { return parts[0] }
        if !result.left { parts.append(host + " could not be reached.") }
        if erase && !result.erased { parts.append("What this computer sent to " + host + " is still there.") }
        if !erase { parts.append("Its copy on " + host + " stays, and your other devices keep it.") }
        return parts.joined(separator: " ")
    }
}
