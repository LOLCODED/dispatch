import AppKit
import AVFoundation
import Speech
import WebKit

enum DictationIssue {
    static let focus = "Dictation needs focus. Click this Dispatch window and try again."
    static let microphone = "Allow Dispatch in System Settings → Privacy & Security → Microphone, then try again."
    static let speech = "Allow Dispatch in System Settings → Privacy & Security → Speech Recognition, then try again."
    static let input = "No usable microphone. Choose an input in System Settings → Sound → Input."
    static let unavailable = "Speech recognition is temporarily unavailable. Try again in a moment."
    static let silence = "No speech detected. Check the input level in System Settings → Sound → Input and try again."

    static func recognition(_ error: NSError, language: String) -> String {
        switch (error.domain, error.code) {
        case ("kLSRErrorDomain", 102):
            return "Speech files for \(language) are missing. Add the language in System Settings → Keyboard → Dictation and let it download."
        case ("kLSRErrorDomain", 201):
            return "Dictation is off. Turn it on in System Settings → Keyboard → Dictation."
        case ("kAFAssistantErrorDomain", 1700): return speech
        case ("kAFAssistantErrorDomain", 1110): return silence
        default: return unavailable
        }
    }
}

// One foreground, user-initiated recording. Audio never crosses the web bridge.
final class Dictation: NSObject, WKScriptMessageHandlerWithReply {
    let port: Int
    private weak var owner: WKWebView?
    private var current: String?
    private var engine: AVAudioEngine?
    private var recognizer: SFSpeechRecognizer?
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
            replyHandler(nil, "Open a local Dispatch profile to dictate.")
            return
        }
        if data["action"] == "start" {
            guard current == nil else {
                replyHandler(nil, "Stop dictation in the other window first.")
                return
            }
            guard view.window?.isKeyWindow == true else {
                replyHandler(nil, DictationIssue.focus)
                return
            }
            current = id
            owner = view
            reply = replyHandler
            SFSpeechRecognizer.requestAuthorization { status in
                DispatchQueue.main.async {
                    guard self.current == id else { return }
                    guard status == .authorized else {
                        self.finish(DictationIssue.speech)
                        return
                    }
                    self.afterPrompt(id) { self.requestMicrophone(id) }
                }
            }
            return
        }
        if current == id && owner === view {
            if data["action"] == "stop" && task != nil { stop(id) }
            else { cancel(view) }
        }
        replyHandler(true, nil)
    }

    // A system permission sheet can return before the window becomes key.
    // Give it one short grace period, never activate a background window.
    private func afterPrompt(_ id: String, proceed: @escaping () -> Void) {
        if owner?.window?.isKeyWindow == true { proceed(); return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.75) {
            guard self.current == id else { return }
            guard self.owner?.window?.isKeyWindow == true else {
                self.finish(DictationIssue.focus)
                return
            }
            proceed()
        }
    }

    private func requestMicrophone(_ id: String) {
        AVCaptureDevice.requestAccess(for: .audio) { allowed in
            DispatchQueue.main.async {
                guard self.current == id else { return }
                guard allowed else {
                    self.finish(DictationIssue.microphone)
                    return
                }
                self.afterPrompt(id) { self.listen(id) }
            }
        }
    }

    private func listen(_ id: String) {
        guard let recognizer = SFSpeechRecognizer() else {
            finish("No speech recognizer for \(Locale.current.identifier). Choose a supported language in System Settings → Keyboard → Dictation.")
            return
        }
        let language = recognizer.locale.identifier
        guard recognizer.supportsOnDeviceRecognition else {
            finish("On-device speech is unavailable for \(language). In System Settings → Keyboard → Dictation, check that Dictation is on and the language is downloaded, then retry.")
            return
        }
        guard recognizer.isAvailable else { finish(DictationIssue.unavailable); return }
        guard AVCaptureDevice.default(for: .audio) != nil else { finish(DictationIssue.input); return }
        let audio = AVAudioEngine(), input = audio.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
            finish(DictationIssue.input)
            return
        }
        let buffer = SFSpeechAudioBufferRecognitionRequest()
        buffer.requiresOnDeviceRecognition = true
        buffer.shouldReportPartialResults = true
        self.recognizer = recognizer
        request = buffer
        engine = audio
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { samples, _ in buffer.append(samples) }
        task = recognizer.recognitionTask(with: buffer) { result, error in
            DispatchQueue.main.async {
                guard self.current == id else { return }
                if let result = result { self.partial = result.bestTranscription.formattedString }
                if let error {
                    self.finish(DictationIssue.recognition(error as NSError, language: language))
                } else if result?.isFinal == true { self.finish() }
            }
        }
        do { try audio.start() }
        catch { finish("Could not start the microphone. Check System Settings → Sound → Input and try again."); return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 55) { [weak self] in
            if self?.current == id { self?.stop(id) }
        }
    }

    private func stop(_ id: String) {
        guard let engine else { return }
        engine.stop()
        engine.inputNode.removeTap(onBus: 0)
        self.engine = nil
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
        if owner === view { finish(cancelled: true) }
    }

    private func finish(_ error: String? = nil, cancelled: Bool = false) {
        current = nil
        engine?.stop()
        engine?.inputNode.removeTap(onBus: 0)
        engine = nil
        task?.cancel()
        task = nil
        recognizer = nil
        request = nil
        owner = nil
        if cancelled { reply?("", nil) }
        else if let error { reply?(nil, error) }
        else if partial.isEmpty { reply?(nil, DictationIssue.silence) }
        else { reply?(partial, nil) }
        reply = nil
        partial = ""
    }
}
