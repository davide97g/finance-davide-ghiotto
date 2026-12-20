import Foundation

/// Categories, tags and recurring templates. These change rarely, so they go
/// straight to the server (like on the web) instead of through the outbox:
/// offline, the edit is refused with a message rather than queued.
extension AppStore {
    /// Antd preset names, the same ones the web stores (`colorOf` in `src/ui/format.ts`).
    static let colorPresets = ["red", "volcano", "orange", "gold", "yellow", "lime", "green",
                               "cyan", "blue", "geekblue", "purple", "magenta", "grey"]

    private var client: APIClient { .shared }

    /// True (with a message shown) when offline, so the edit must not go ahead.
    private func blockedOffline() -> Bool {
        guard !isDemo, !isOnline else { return false }
        show(.info("Connect to the internet to change this."))
        return true
    }

    private func report(_ error: Error, conflict: String? = nil) {
        if AppStore.isNetwork(error) {
            show(.info("Can't reach the server. Try again when you're online."))
        } else if let conflict, (error as? APIError)?.status == 409 {
            show(.error(conflict))
        } else {
            show(.error(error.localizedDescription))
        }
    }

    private static func byName<T>(_ name: KeyPath<T, String>) -> (T, T) -> Bool {
        { $0[keyPath: name].localizedCaseInsensitiveCompare($1[keyPath: name]) == .orderedAscending }
    }

    // MARK: Categories

    /// Creates when `category.id` is empty, else updates. Returns whether it saved.
    @discardableResult
    func saveCategory(_ category: Category) async -> Bool {
        if blockedOffline() { return false }
        do {
            var saved = category
            if isDemo {
                if saved.id.isEmpty { saved.id = "c\(Int(Date.now.timeIntervalSince1970 * 1000))" }
            } else if category.id.isEmpty {
                saved = try await client.post("/categories", category)
            } else {
                saved = try await client.put("/categories/\(category.id)", category)
            }
            var list = categories.filter { $0.id != saved.id }
            list.append(saved)
            categories = list.sorted(by: Self.byName(\.name))
            schedulePersist()
            return true
        } catch {
            report(error)
            return false
        }
    }

    @discardableResult
    func deleteCategory(_ category: Category) async -> Bool {
        if blockedOffline() { return false }
        do {
            if !isDemo { try await client.delete("/categories/\(category.id)") }
            categories.removeAll { $0.id == category.id }
            schedulePersist()
            return true
        } catch {
            report(error, conflict: "\(category.title) is still used by transactions or recurring payments, so it can't be deleted.")
            return false
        }
    }

    // MARK: Tags

    @discardableResult
    func saveTag(_ tag: Tag) async -> Bool {
        if blockedOffline() { return false }
        do {
            var saved = tag
            if isDemo {
                if saved.id.isEmpty { saved.id = "t\(Int(Date.now.timeIntervalSince1970 * 1000))" }
            } else if tag.id.isEmpty {
                saved = try await client.post("/tags", tag)
            } else {
                saved = try await client.put("/tags/\(tag.id)", tag)
            }
            var list = tags.filter { $0.id != saved.id }
            list.append(saved)
            tags = list.sorted(by: Self.byName(\.name))
            schedulePersist()
            return true
        } catch {
            report(error)
            return false
        }
    }

    @discardableResult
    func deleteTag(_ tag: Tag) async -> Bool {
        if blockedOffline() { return false }
        do {
            if !isDemo { try await client.delete("/tags/\(tag.id)") }
            tags.removeAll { $0.id == tag.id }
            schedulePersist()
            return true
        } catch {
            report(error, conflict: "\(tag.name) is still in use, so it can't be deleted.")
            return false
        }
    }

    // MARK: Recurring

    func loadRecurring() async -> [Recurring]? {
        #if DEBUG
        if isDemo { return Self.demoRecurring }
        #endif
        do {
            let rows: [Recurring] = try await client.get("/recurring")
            return rows.sorted { ($0.active ? 0 : 1, $0.dayOfMonth) < ($1.active ? 0 : 1, $1.dayOfMonth) }
        } catch {
            report(error)
            return nil
        }
    }

    /// Saves an edited template. Turning one back on moves `lastPeriod` up to
    /// now: the server catches up every month after `lastPeriod`, so a
    /// template paused since March would otherwise add each missed month at once.
    func saveRecurring(_ template: Recurring, wasActive: Bool) async -> Recurring? {
        if blockedOffline() { return nil }
        var updated = template
        if template.active && !wasActive { updated.lastPeriod = Self.resumePeriod(day: template.dayOfMonth) }
        do {
            if isDemo { return updated }
            return try await client.put("/recurring/\(template.id)", updated)
        } catch {
            report(error)
            return nil
        }
    }

    func deleteRecurring(_ template: Recurring) async -> Bool {
        if blockedOffline() { return false }
        do {
            if !isDemo { try await client.delete("/recurring/\(template.id)") }
            return true
        } catch {
            report(error)
            return false
        }
    }

    /// The period to mark as done when a template resumes today: this month
    /// once its day has passed (that payment was most likely logged by hand),
    /// else last month, so this month's still comes.
    static func resumePeriod(day: Int, today: Date = .now) -> String {
        let cal = Calendar.current
        let thisMonth = DateFormatting.period(today)
        guard cal.component(.day, from: today) < day,
              let previous = cal.date(byAdding: .month, value: -1, to: today) else { return thisMonth }
        return DateFormatting.period(previous)
    }
}
