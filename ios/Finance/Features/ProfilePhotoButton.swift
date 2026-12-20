import PhotosUI
import SwiftUI

/// The avatar in Profile: tap to pick a photo, or (with one set) to change or
/// remove it. Same photo on the web; see `Core/ProfilePhoto.swift`.
struct ProfilePhotoButton: View {
    @Environment(AppStore.self) private var store
    var size: CGFloat = 68

    @State private var picking = false
    @State private var menu = false
    @State private var selection: PhotosPickerItem?
    @State private var busy = false

    private var hasPhoto: Bool { store.user?.photoURL != nil }

    var body: some View {
        Button {
            Haptics.tap()
            if hasPhoto { menu = true } else { picking = true }
        } label: {
            ZStack(alignment: .bottomTrailing) {
                UserAvatar(user: store.user, size: size)
                    .opacity(busy ? 0.4 : 1)
                    .overlay { if busy { ProgressView().tint(Theme.ink) } }
                Image(systemName: "camera.fill")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(Theme.canvas)
                    .frame(width: 26, height: 26)
                    .background(Theme.ink, in: Circle())
                    .overlay(Circle().strokeBorder(Theme.surface, lineWidth: 3))
                    .offset(x: 2, y: 2)
            }
        }
        .buttonStyle(.plain)
        .disabled(busy)
        .accessibilityLabel(hasPhoto ? "Change or remove photo" : "Add a photo")
        .confirmationDialog("Profile photo", isPresented: $menu, titleVisibility: .hidden) {
            Button("Choose new photo") { picking = true }
            Button("Remove photo", role: .destructive) {
                Task {
                    busy = true
                    if await store.removePhoto() { store.show(.success("Photo removed")) }
                    busy = false
                }
            }
        }
        .photosPicker(isPresented: $picking, selection: $selection, matching: .images)
        .onChange(of: selection) { _, item in
            guard let item else { return }
            selection = nil
            Task {
                busy = true
                defer { busy = false }
                guard let data = try? await item.loadTransferable(type: Data.self),
                      let image = UIImage(data: data) else {
                    store.show(.error("Couldn't read that photo."))
                    return
                }
                if await store.setPhoto(image) { store.show(.success("Photo updated")) }
            }
        }
    }
}
