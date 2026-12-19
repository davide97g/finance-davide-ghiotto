import Foundation

/// A write made on the phone that the server has not acknowledged yet.
/// Ops are replayed in order; the store keeps at most one create or update per
/// transaction by folding later edits into the earlier op.
struct PendingOp: Codable, Identifiable, Hashable {
    enum Kind: String, Codable { case create, update, delete, recurring }

    var id = UUID()
    var kind: Kind
    /// Local id (`local-…`) for creates, server id otherwise. Unused for `recurring`.
    var transactionId: String
    var payload: TransactionPayload?
    var recurring: RecurringPayload?
    var attempts = 0
}

/// Everything the app needs to open without a network: the last server state
/// plus the outbox. One JSON file in Application Support, excluded from backup.
struct Snapshot: Codable {
    var userId: String?
    var user: AppUser?
    var categories: [Category] = []
    var tags: [Tag] = []
    var usage: [String: Int] = [:]
    var byYear: [Int: [Transaction]] = [:]
    var outbox: [PendingOp] = []
    var savedAt = Date.now
}

enum SnapshotStore {
    private static var url: URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var file = dir.appendingPathComponent("ledger.json")
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? file.setResourceValues(values)
        return file
    }

    static func load() -> Snapshot? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(Snapshot.self, from: data)
    }

    /// Encodes and writes off the main thread; the file is replaced atomically,
    /// and with complete-until-first-unlock protection.
    static func save(_ snapshot: Snapshot) async {
        let target = url
        await Task.detached(priority: .utility) {
            guard let data = try? JSONEncoder().encode(snapshot) else { return }
            try? data.write(to: target, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        }.value
    }

    static func wipe() {
        try? FileManager.default.removeItem(at: url)
    }
}
