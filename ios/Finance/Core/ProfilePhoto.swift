import SwiftUI
import UIKit

// Profile photo, the same on every device and on the web
// (`backend/src/routes/profile.ts`). The photo is cropped to a centred square
// and shrunk to 512 px here, uploaded as a JPEG data URL, and served back at a
// versioned `photoURL` (`/api/profile/photo/<uid>?v=…`) that needs the session,
// so it is fetched with the bearer token and kept on disk for offline use.

/// Downloaded photos by `photoURL`, in memory and in Caches.
@MainActor @Observable
final class PhotoCache {
    static let shared = PhotoCache()

    private(set) var images: [String: UIImage] = [:]
    @ObservationIgnored private var loading: Set<String> = []

    private var folder: URL {
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        let url = base.appendingPathComponent("ProfilePhotos", isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    /// One file per photo version: `<uid>_<version>.img`.
    nonisolated static func fileName(for path: String) -> String {
        let allowed = CharacterSet.alphanumerics
        let parts = path.split(separator: "/").last.map(String.init) ?? path
        return String(parts.unicodeScalars.map { allowed.contains($0) ? Character($0) : "_" }) + ".img"
    }

    func image(for path: String?) -> UIImage? {
        guard let path else { return nil }
        return images[path]
    }

    /// Memory, then disk, then the server.
    func load(_ path: String?) async {
        guard let path, images[path] == nil, !loading.contains(path) else { return }
        let file = folder.appendingPathComponent(Self.fileName(for: path))
        if let data = try? Data(contentsOf: file), let image = UIImage(data: data) {
            images[path] = image
            return
        }
        guard path.hasPrefix("/"), let url = URL(string: APIClient.shared.server + path) else { return }
        loading.insert(path)
        defer { loading.remove(path) }
        var request = URLRequest(url: url)
        if let token = APIClient.shared.token {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let image = UIImage(data: data) else { return }
        store(data, image: image, for: path)
    }

    /// Keeps a photo we already have (just uploaded), dropping older versions.
    func store(_ data: Data, image: UIImage, for path: String) {
        images[path] = image
        let name = Self.fileName(for: path)
        let prefix = name.split(separator: "_").first.map(String.init) ?? name
        if let old = try? FileManager.default.contentsOfDirectory(atPath: folder.path) {
            for file in old where file.hasPrefix(prefix + "_") && file != name {
                try? FileManager.default.removeItem(at: folder.appendingPathComponent(file))
            }
        }
        try? data.write(to: folder.appendingPathComponent(name), options: .atomic)
    }

    /// Memory only: a list photo whose upload is queued (its bytes are in the outbox).
    func hold(_ image: UIImage, for path: String) { images[path] = image }
    func drop(_ path: String) { images[path] = nil }

    func wipe() {
        images = [:]
        try? FileManager.default.removeItem(at: folder)
    }
}

/// Photos of list items: whole (not cropped), at most 1280 px on the long side.
enum ItemPhoto {
    static let side: CGFloat = 1280
    static let maxBytes = 300_000

    /// Shrinks to JPEG, stepping quality down until it fits `maxBytes`.
    /// Re-drawing bakes the orientation in and drops the EXIF data (location).
    static func compress(_ image: UIImage) -> (data: Data, image: UIImage)? {
        let pixels = CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
        let long = max(pixels.width, pixels.height)
        guard long > 0 else { return nil }
        let scale = min(1, side / long)
        let size = CGSize(width: max(1, (pixels.width * scale).rounded()), height: max(1, (pixels.height * scale).rounded()))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let rendered = UIGraphicsImageRenderer(size: size, format: format).image { ctx in
            // JPEG has no transparency: without this a cut-out PNG turns black.
            UIColor.white.setFill()
            ctx.fill(CGRect(origin: .zero, size: size))
            image.draw(in: CGRect(origin: .zero, size: size))
        }
        var result: Data?
        for quality in [0.8, 0.7, 0.6, 0.5, 0.4] {
            result = rendered.jpegData(compressionQuality: quality)
            if let result, result.count <= maxBytes { break }
        }
        return result.map { ($0, rendered) }
    }
}

enum ProfilePhoto {
    static let side: CGFloat = 512

    /// A centred square, at most 512 px, orientation baked in, as JPEG.
    static func prepare(_ image: UIImage) -> (data: Data, image: UIImage)? {
        let pixels = CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
        let crop = min(pixels.width, pixels.height)
        guard crop > 0 else { return nil }
        let side = min(Self.side, crop)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let scale = side / crop
        let rendered = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { _ in
            // `draw(in:)` applies the image's orientation.
            let width = pixels.width * scale
            let height = pixels.height * scale
            image.draw(in: CGRect(x: (side - width) / 2, y: (side - height) / 2, width: width, height: height))
        }
        guard let data = rendered.jpegData(compressionQuality: 0.85) else { return nil }
        return (data, rendered)
    }

    /// DEBUG screenshots (`-demo -demoPhoto 1`): a drawn stand-in photo.
    @MainActor
    static func demoSample() -> String? {
        #if DEBUG
        guard ProcessInfo.processInfo.arguments.contains("-demoPhoto") else { return nil }
        let size = CGSize(width: 512, height: 512)
        let image = UIGraphicsImageRenderer(size: size).image { ctx in
            let colors = [UIColor(red: 0.98, green: 0.62, blue: 0.38, alpha: 1).cgColor,
                          UIColor(red: 0.45, green: 0.32, blue: 0.78, alpha: 1).cgColor]
            let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors as CFArray, locations: [0, 1])!
            ctx.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 512, y: 512), options: [])
            let symbol = UIImage(systemName: "person.fill")!.withTintColor(.white.withAlphaComponent(0.9), renderingMode: .alwaysOriginal)
            symbol.draw(in: CGRect(x: 116, y: 140, width: 280, height: 300))
        }
        guard let data = image.jpegData(compressionQuality: 0.85) else { return nil }
        let path = "/api/profile/photo/demo?v=1"
        PhotoCache.shared.store(data, image: image, for: path)
        return path
        #else
        return nil
        #endif
    }
}

extension AppStore {
    private struct PhotoBody: Encodable { let image: String }

    /// Uploads a new photo; false (with a message shown) when it did not go through.
    func setPhoto(_ picked: UIImage) async -> Bool {
        guard let prepared = ProfilePhoto.prepare(picked) else {
            show(.error("Couldn't read that photo."))
            return false
        }
        if isDemo {
            let path = "/api/profile/photo/demo?v=\(Int(Date().timeIntervalSince1970 * 1000))"
            PhotoCache.shared.store(prepared.data, image: prepared.image, for: path)
            user = user.map { AppUser(uid: $0.uid, email: $0.email, displayName: $0.displayName, photoURL: path, isAdmin: $0.isAdmin) }
            return true
        }
        guard isOnline else {
            show(.info("Connect to the internet to change your photo."))
            return false
        }
        do {
            let body = PhotoBody(image: "data:image/jpeg;base64," + prepared.data.base64EncodedString())
            let updated: AppUser = try await APIClient.shared.put("/profile/photo", body)
            if let path = updated.photoURL {
                PhotoCache.shared.store(prepared.data, image: prepared.image, for: path)
            }
            user = updated
            schedulePersist()
            return true
        } catch {
            show(.error(AppStore.isNetwork(error)
                ? "Can't reach the server. Try again when you're online."
                : "Couldn't update the photo. Try again."))
            return false
        }
    }

    func removePhoto() async -> Bool {
        let cleared = user.map { AppUser(uid: $0.uid, email: $0.email, displayName: $0.displayName, photoURL: nil, isAdmin: $0.isAdmin) }
        if isDemo { user = cleared; return true }
        guard isOnline else {
            show(.info("Connect to the internet to change your photo."))
            return false
        }
        do {
            try await APIClient.shared.delete("/profile/photo")
            user = cleared
            schedulePersist()
            return true
        } catch {
            show(.error("Couldn't remove the photo. Try again."))
            return false
        }
    }

    /// Another device changed the photo (or name): read the user again.
    func reloadUser() async {
        guard !isDemo, let fresh: AppUser = try? await APIClient.shared.get("/auth/me") else { return }
        if fresh != user {
            user = fresh
            schedulePersist()
        }
    }
}

/// The user's photo inside a thin lime ring, or their initials on lime.
struct UserAvatar: View {
    let user: AppUser?
    var size: CGFloat = 46

    private var cache: PhotoCache { .shared }

    var body: some View {
        Group {
            if let image = cache.image(for: user?.photoURL) {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFill()
                    .frame(width: size, height: size)
                    .clipShape(Circle())
                    .overlay(Circle().strokeBorder(Theme.lime, lineWidth: max(2, size * 0.052)))
            } else {
                Text(user?.initials.isEmpty == false ? user!.initials : "·")
                    .font(.app(size * 0.33, .bold))
                    .foregroundStyle(Theme.onLime)
                    .frame(width: size, height: size)
                    .background(Theme.lime, in: Circle())
            }
        }
        .task(id: user?.photoURL) { await cache.load(user?.photoURL) }
        .accessibilityHidden(true)
    }
}
