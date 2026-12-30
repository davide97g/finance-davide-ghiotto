import Foundation

/// A write made on the phone that the server has not acknowledged yet.
/// Ops are replayed in order; the store keeps at most one create or update per
/// transaction by folding later edits into the earlier op.
struct PendingOp: Codable, Identifiable, Hashable {
    enum Kind: String, Codable { case create, update, delete, recurring, listCreate, listUpdate, listDelete, listPhoto, budgets }

    var id = UUID()
    var kind: Kind
    /// Local id (`local-…`) for creates, server id otherwise. Unused for `recurring`.
    var transactionId: String
    var payload: TransactionPayload?
    var recurring: RecurringPayload?
    /// Checklist ops: which list, and the item content.
    var list: ChecklistKind?
    var item: ChecklistPayload?
    /// `listPhoto`: the compressed JPEG to upload; nil removes the photo.
    var photo: Data?
    var budgets: Budgets?
    /// Held back until then (a delete waits out its undo window).
    var notBefore: Date?
    var attempts = 0
    /// Sent without a clear answer: the server may hold it. Optional so
    /// outboxes written by earlier builds still decode.
    var maybeSent: Bool?

    /// The id a create asks the server to use, the same on every replay, so
    /// one that arrived without us hearing back is not stored twice.
    var serverId: String { id.uuidString.replacingOccurrences(of: "-", with: "") }

    /// Stands in for the item's `photoURL` until the upload is through.
    var localPhotoURL: String? { photo == nil ? nil : "local-\(id.uuidString)" }
}

/// A create's body with the id it asks for next to the payload's own fields.
struct CreateBody<Payload: Encodable>: Encodable {
    let id: String
    let payload: Payload

    private enum Key: String, CodingKey { case id }

    func encode(to encoder: Encoder) throws {
        try payload.encode(to: encoder)
        var container = encoder.container(keyedBy: Key.self)
        try container.encode(id, forKey: .id)
    }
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
    // Optional so snapshots written by earlier builds still decode.
    var groceries: [ChecklistItem]?
    var todos: [ChecklistItem]?
    var budgets: Budgets?
    var household: Household?
    var savedAt = Date.now
}

enum SnapshotStore {
    static let appGroup = "group.it.davideghiotto.finance"

    /// In the App Group container, so the widget can read it. A file left in
    /// Application Support by an earlier build moves over once.
    private static var url: URL {
        let fm = FileManager.default
        let legacy = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("ledger.json")
        guard let group = fm.containerURL(forSecurityApplicationGroupIdentifier: appGroup) else {
            try? fm.createDirectory(at: legacy.deletingLastPathComponent(), withIntermediateDirectories: true)
            return legacy
        }
        let dir = group.appendingPathComponent("Library/Application Support", isDirectory: true)
        try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        var file = dir.appendingPathComponent("ledger.json")
        if !fm.fileExists(atPath: file.path), fm.fileExists(atPath: legacy.path) {
            try? fm.moveItem(at: legacy, to: file)
        }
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
