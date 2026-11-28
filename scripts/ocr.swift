// macOS only (Vision framework). Usage: swift ocr.swift shot_*.png
import Foundation
import Vision
for path in CommandLine.arguments.dropFirst() {
    let request = VNRecognizeTextRequest()
    request.recognitionLanguages = ["ko-KR", "en-US"]
    request.recognitionLevel = .accurate
    try VNImageRequestHandler(url: URL(fileURLWithPath:path)).perform([request])
    print(URL(fileURLWithPath:path).lastPathComponent)
    for r in (request.results ?? []).sorted(by: { $0.boundingBox.midY > $1.boundingBox.midY }) {
        if let text = r.topCandidates(1).first?.string {
            print(String(format:"%.2f %.2f",r.boundingBox.midX,1-r.boundingBox.midY),text)
        }
    }
}
