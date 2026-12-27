import Foundation
import Network
import ApplicationServices

// 所有连接在同一队列上解析，编辑器一次仅处理一篇。断线不自动重试。
final class Listener {
    private let queue = DispatchQueue(label: "top.hazenix.drafts.local")
    private let listener: NWListener
    private var busy = false
    private var seen = Set<UUID>()
    private var openCount = 0
    private let editor = Editor()
    var onError: (() -> Void)?

    init() throws {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: Request.port)!)
        listener = try NWListener(using: parameters)
    }

    func start() {
        listener.stateUpdateHandler = { [weak self] state in
            if case .failed = state { self?.onError?() }
        }
        listener.newConnectionHandler = { [weak self] connection in
            guard let self, self.openCount < 8 else { connection.cancel(); return }
            self.openCount += 1
            connection.stateUpdateHandler = { state in
                if case .cancelled = state { self.openCount -= 1 }
            }
            connection.start(queue: self.queue)
            let deadline = DispatchWorkItem { [weak connection] in connection?.cancel() }
            self.queue.asyncAfter(deadline: .now() + 12, execute: deadline)
            self.read(connection, Data(), nil, deadline)
        }
        listener.start(queue: queue)
    }

    private func read(_ connection: NWConnection, _ buffer: Data, _ request: Request?, _ timeout: DispatchWorkItem) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { bytes, _, done, error in
            guard let bytes, error == nil else { connection.cancel(); return }
            var data = buffer
            data.append(bytes)
            var parsed = request
            if parsed == nil {
                if let end = data.range(of: Data("\r\n\r\n".utf8)) {
                    guard end.upperBound <= 16384,
                          let header = String(data: data[..<end.lowerBound], encoding: .utf8),
                          let headerRequest = Request(header) else { connection.cancel(); return }
                    parsed = headerRequest
                    data = Data(data[end.upperBound...])
                } else if data.count > 16384 { connection.cancel(); return }
            }
            guard let parsed, data.count >= parsed.length else {
                if done { connection.cancel() } else { self.read(connection, data, parsed, timeout) }
                return
            }
            timeout.cancel()
            guard data.count == parsed.length else { connection.cancel(); return }
            self.handle(connection, parsed, data)
        }
    }

    private func handle(_ connection: NWConnection, _ request: Request, _ data: Data) {
        if request.method == "OPTIONS" { reply(connection, "204 No Content", Data()); return }
        if request.method == "GET" {
            let status = HelperStatus(ready: ChromeAccess.allowed())
            guard let bytes = try? JSONEncoder().encode(status) else { connection.cancel(); return }
            reply(connection, "200 OK", bytes)
            return
        }
        guard let draft = try? JSONDecoder().decode(Draft.self, from: data) else {
            reply(connection, "400 Bad Request", Data()); return
        }
        guard !busy, !seen.contains(draft.taskId) else { reply(connection, "409 Conflict", Data()); return }
        guard draft.valid else { finish(connection, Receipt(draft, "failed", reason: .invalid)); return }
        guard ChromeAccess.allowed() else { finish(connection, Receipt(draft, "failed", reason: .permission)); return }
        busy = true
        seen.insert(draft.taskId)
        DispatchQueue.global(qos: .userInitiated).async {
            let receipt = self.editor.run(draft)
            self.queue.async { self.busy = false; self.finish(connection, receipt) }
        }
    }

    private func finish(_ connection: NWConnection, _ result: Receipt) {
        reply(connection, "200 OK", (try? JSONEncoder().encode(result)) ?? Data())
    }

    private func reply(_ connection: NWConnection, _ status: String, _ data: Data) {
        let headers = ["HTTP/1.1 " + status, "Access-Control-Allow-Origin: " + Request.origin,
            "Access-Control-Allow-Methods: GET, POST, OPTIONS",
            "Access-Control-Allow-Headers: Content-Type, X-Hazenix-Draft",
            "Access-Control-Allow-Private-Network: true", "Connection: close", "Cache-Control: no-store",
            "Content-Type: application/json", "Content-Length: \(data.count)", "", ""]
        let message = Data(headers.joined(separator: "\r\n").utf8) + data
        connection.send(content: message, completion: .contentProcessed { _ in connection.cancel() })
    }
}
