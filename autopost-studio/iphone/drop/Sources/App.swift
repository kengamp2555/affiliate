// AutoPost Drop: the Mac copies clips into this app's Documents/inbox (xcrun devicectl device copy to),
// then launches the app; it saves every video in the inbox to the Photos library, deletes it,
// and writes Documents/result.json so the Mac can read back what happened.
import SwiftUI
import Photos

@main
struct AutoPostDropApp: App {
    @StateObject var model = DropModel()
    var body: some Scene {
        WindowGroup {
            VStack(spacing: 16) {
                Text("AutoPost Drop").font(.title2).bold()
                Text(model.status).multilineTextAlignment(.center).padding()
            }
            .onAppear { model.run() }
        }
    }
}

final class DropModel: ObservableObject {
    @Published var status = "รอคลิปจาก Mac…"
    private var running = false

    var docs: URL { FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0] }

    func run() {
        if running { return }
        running = true
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { auth in
            guard auth == .authorized || auth == .limited else {
                self.finish(saved: [], error: "no photo permission (\(auth.rawValue))")
                return
            }
            self.saveInbox()
        }
    }

    private func saveInbox() {
        let inbox = docs.appendingPathComponent("inbox")
        try? FileManager.default.createDirectory(at: inbox, withIntermediateDirectories: true)
        let files = ((try? FileManager.default.contentsOfDirectory(at: inbox, includingPropertiesForKeys: nil)) ?? [])
            .filter { ["mp4", "mov", "m4v"].contains($0.pathExtension.lowercased()) }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
        var saved: [String] = []
        var lastError: String?
        let group = DispatchGroup()
        for f in files {
            group.enter()
            PHPhotoLibrary.shared().performChanges({
                PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: f)
            }) { ok, err in
                if ok { saved.append(f.lastPathComponent) }
                else { lastError = "\(f.lastPathComponent): " + (err?.localizedDescription ?? "save failed") }
                // never keep a file around: a broken one (e.g. a half-copied clip) would fail again on every run
                try? FileManager.default.removeItem(at: f)
                group.leave()
            }
            group.wait()
        }
        finish(saved: saved, error: lastError)
    }

    private func finish(saved: [String], error: String?) {
        let result: [String: Any] = ["at": Date().timeIntervalSince1970, "saved": saved, "error": error ?? NSNull()]
        if let data = try? JSONSerialization.data(withJSONObject: result) {
            try? data.write(to: docs.appendingPathComponent("result.json"))
        }
        DispatchQueue.main.async {
            self.status = error.map { "ผิดพลาด: \($0)" } ?? "บันทึกลงอัลบั้มแล้ว \(saved.count) คลิป"
            self.running = false
        }
    }
}
