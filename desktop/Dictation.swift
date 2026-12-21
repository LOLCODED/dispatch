import AppKit
import AVFoundation
import Speech
import WebKit

// One foreground, user-initiated recording. Audio never crosses the web bridge.
final class Dictation: NSObject, WKScriptMessageHandlerWithReply {
    private let port: Int
    private weak var owner: WKWebView?
    private var current: String?
    private var engine: AVAudioEngine?
    private var task: SFSpeechRecognitionTask?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var reply: ((Any?, String?) -> Void)?
    private var partial = ""

    init(port: Int) { self.port = port }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, origin.protocol == "http", origin.host == "127.0.0.1",
              origin.port == port, let view = message.webView,
              let data = message.body as? [String: String], let id = data["id"] else {
            replyHandler(nil, "Dictation requires a Dispatch window.")
            return
        }
        if data["action"] == "start" {
            guard current == nil, view.window?.isKeyWindow == true else {
                replyHandler(nil, "Use one focused window for dictation.")
                return
            }
            current = id
            owner = view
            reply = replyHandler
            SFSpeechRecognizer.requestAuthorization { status in
                DispatchQueue.main.async {
                    guard self.current == id else { return }
                    guard status == .authorized else {
                        self.finish("Allow Speech Recognition for Dispatch in System Settings.")
                        return
                    }
                    AVCaptureDevice.requestAccess(for: .audio) { allowed in
                        DispatchQueue.main.async {
                            guard self.current == id else { return }
                            guard allowed else {
                                self.finish("Allow Microphone for Dispatch in System Settings.")
                                return
                            }
                            self.listen(id)
                        }
                    }
                }
            }
            return
        }
        if current == id && owner === view {
            if data["action"] == "stop" && engine != nil { stop(id) }
            else { finish("Dictation cancelled.") }
        }
        replyHandler(true, nil)
    }

    private func listen(_ id: String) {
        guard owner?.window?.isKeyWindow == true, let recognizer = SFSpeechRecognizer(),
              recognizer.isAvailable, recognizer.supportsOnDeviceRecognition else {
            finish("On-device dictation is unavailable. Check your language settings and window focus.")
            return
        }
        let audio = AVAudioEngine(), input = audio.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
            finish("Choose a microphone in System Settings.")
            return
        }
        let buffer = SFSpeechAudioBufferRecognitionRequest()
        buffer.requiresOnDeviceRecognition = true
        buffer.shouldReportPartialResults = true
        request = buffer
        engine = audio
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { samples, _ in buffer.append(samples) }
        task = recognizer.recognitionTask(with: buffer) { result, error in
            DispatchQueue.main.async {
                guard self.current == id else { return }
                if let result = result { self.partial = result.bestTranscription.formattedString }
                if result?.isFinal == true || error != nil { self.finish() }
            }
        }
        do { try audio.start() }
        catch { finish("Could not start the microphone."); return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 55) { [weak self] in
            if self?.current == id { self?.stop(id) }
        }
    }

    private func stop(_ id: String) {
        engine?.stop()
        engine?.inputNode.removeTap(onBus: 0)
        engine = nil
        request?.endAudio()
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
            if self?.current == id { self?.finish() }
        }
    }

    func lostFocus(_ view: WKWebView) {
        // The initial system permission sheets can also take focus.
        if owner === view, engine != nil, let id = current { stop(id) }
    }

    func cancel(_ view: WKWebView) {
        if owner === view { finish("Dictation cancelled.") }
    }

    private func finish(_ error: String? = nil) {
        current = nil
        engine?.stop()
        engine?.inputNode.removeTap(onBus: 0)
        engine = nil
        task?.cancel()
        task = nil
        request = nil
        owner = nil
        let message = error ?? (partial.isEmpty ? "No speech detected. Try again." : nil)
        reply?(message == nil ? partial : nil, message)
        reply = nil
        partial = ""
    }
}
