import PhotosUI
import SwiftUI

/// One list item up close: name, note, photo. There is no Save: text is kept
/// when a field is left or the sheet closes, a photo as soon as it is picked.
/// Works offline, like the rest of the lists.
struct ChecklistItemSheet: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    let kind: ChecklistKind
    let item: ChecklistItem

    @State private var label: String
    @State private var note: String
    /// What was last written, so an untouched field never overwrites a change from another device.
    @State private var savedLabel: String
    @State private var savedNote: String
    @State private var picking = false
    @State private var shooting = false
    @State private var selection: PhotosPickerItem?
    @State private var busy = false
    @FocusState private var field: Field?

    private enum Field { case label, note }

    init(kind: ChecklistKind, item: ChecklistItem) {
        self.kind = kind
        self.item = item
        _label = State(initialValue: item.label)
        _note = State(initialValue: item.note ?? "")
        _savedLabel = State(initialValue: item.label)
        _savedNote = State(initialValue: item.note ?? "")
    }

    private var photoURL: String? { store.current(kind, item.id)?.photoURL }

    var body: some View {
        VStack(spacing: 12) {
            HStack {
                Button {
                    Haptics.success()
                    if let current = store.current(kind, item.id) { store.deleteItems(kind, [current]) }
                    dismiss()
                } label: {
                    RoundIcon(symbol: "trash", size: 44, tint: Theme.expense)
                }
                .buttonStyle(.pressable)
                .accessibilityLabel("Delete item")
                Spacer()
                Button { dismiss() } label: {
                    Text("Done")
                        .font(.app(16, .semibold))
                        .foregroundStyle(Theme.onLime)
                        .padding(.horizontal, 20)
                        .frame(height: 44)
                        .background(Theme.lime, in: Capsule())
                }
                .buttonStyle(.pressable)
            }
            .padding(.top, 18)

            ScrollView {
                VStack(spacing: 12) {
                    fields
                    if let photoURL {
                        ItemPhotoView(path: photoURL, fill: false)
                            .frame(maxWidth: .infinity)
                            .frame(maxHeight: 420)
                            .background(Theme.surface)
                            .clipShape(RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
                            .transition(.opacity)
                            .accessibilityLabel("Photo of \(label)")
                    }
                    photoButtons
                }
                .padding(.bottom, 20)
            }
            .scrollIndicators(.hidden)
            .scrollDismissesKeyboard(.interactively)
        }
        .padding(.horizontal, Theme.pad)
        .background(Theme.canvas)
        .animation(.snappy, value: photoURL)
        .onChange(of: field) { commit() }
        .onChange(of: scenePhase) { commit() }
        .onDisappear(perform: commit)
        .photosPicker(isPresented: $picking, selection: $selection, matching: .images)
        .onChange(of: selection) { _, picked in
            guard let picked else { return }
            selection = nil
            Task {
                busy = true
                defer { busy = false }
                guard let data = try? await picked.loadTransferable(type: Data.self), let image = UIImage(data: data) else {
                    store.show(.error("Couldn't read that photo."))
                    return
                }
                await use(image)
            }
        }
        .fullScreenCover(isPresented: $shooting) {
            CameraPicker { image in
                Task {
                    busy = true
                    await use(image)
                    busy = false
                }
            }
            .ignoresSafeArea()
        }
    }

    private var fields: some View {
        VStack(spacing: 0) {
            TextField("Name", text: $label)
                .font(.app(18, .semibold))
                .focused($field, equals: .label)
                .submitLabel(.done)
                .padding(.horizontal, 18)
                .frame(height: 56)
            Rectangle().fill(Theme.line).frame(height: 1).padding(.leading, 18)
            TextField("", text: $note, prompt: Text("Add a note: brand, size, how many…").foregroundStyle(Theme.ink3), axis: .vertical)
                .font(.app(16))
                .lineLimit(3...8)
                .focused($field, equals: .note)
                .padding(.horizontal, 18)
                .padding(.vertical, 14)
                .accessibilityLabel("Note")
        }
        .foregroundStyle(Theme.ink)
        .background(Theme.surface, in: RoundedRectangle(cornerRadius: Theme.radius, style: .continuous))
    }

    private var photoButtons: some View {
        HStack(spacing: 10) {
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                photoButton("Camera", "camera") { shooting = true }
            }
            photoButton(photoURL == nil ? "Add photo" : "Change", "photo") { picking = true }
            if photoURL != nil {
                photoButton("Remove", "xmark", tint: Theme.expense) { store.setPhoto(kind, item, nil) }
            }
        }
        .disabled(busy)
        .opacity(busy ? 0.5 : 1)
        .overlay { if busy { ProgressView().tint(Theme.ink) } }
    }

    private func photoButton(_ title: String, _ symbol: String, tint: Color = Theme.ink, action: @escaping () -> Void) -> some View {
        Button {
            Haptics.tap()
            field = nil
            action()
        } label: {
            HStack(spacing: 7) {
                Image(systemName: symbol)
                Text(title).lineLimit(1).minimumScaleFactor(0.8)
            }
            .font(.app(15, .semibold))
            .foregroundStyle(tint)
            .frame(maxWidth: .infinity)
            .frame(height: 52)
            .background(Theme.surface, in: Capsule())
        }
        .buttonStyle(.pressable)
    }

    private func use(_ image: UIImage) async {
        let compressed = await Task.detached(priority: .userInitiated) { ItemPhoto.compress(image) }.value
        guard let compressed else {
            store.show(.error("Couldn't read that photo."))
            return
        }
        store.setPhoto(kind, item, compressed)
        Haptics.success()
    }

    /// Writes only what was typed here, on top of the row as it is now.
    private func commit() {
        guard var current = store.current(kind, item.id) else { return }
        let name = label.trimmingCharacters(in: .whitespacesAndNewlines)
        let text = String(note.trimmingCharacters(in: .whitespacesAndNewlines).prefix(2000))
        guard (!name.isEmpty && name != savedLabel) || text != savedNote else { return }
        if !name.isEmpty, name != savedLabel { current.label = name; savedLabel = name }
        if text != savedNote { current.note = text.isEmpty ? nil : text; savedNote = text }
        store.updateItem(kind, current)
    }
}

/// An item's photo from `PhotoCache` (memory, disk, then the server).
struct ItemPhotoView: View {
    let path: String?
    /// Fills its frame (row thumbnail) or shows the photo whole.
    var fill: Bool

    var body: some View {
        Group {
            if let image = PhotoCache.shared.image(for: path) {
                Image(uiImage: image).resizable().aspectRatio(contentMode: fill ? .fill : .fit)
            } else {
                Theme.well.overlay { Image(systemName: "photo").foregroundStyle(Theme.ink3) }
                    .frame(minHeight: fill ? 0 : 180)
            }
        }
        .task(id: path) { await PhotoCache.shared.load(path) }
    }
}

/// The system camera; SwiftUI has none of its own.
private struct CameraPicker: UIViewControllerRepresentable {
    let onImage: (UIImage) -> Void
    @Environment(\.dismiss) private var dismiss

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_: UIImagePickerController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(self) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        private let parent: CameraPicker
        init(_ parent: CameraPicker) { self.parent = parent }

        func imagePickerController(_: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            if let image = info[.originalImage] as? UIImage { parent.onImage(image) }
            parent.dismiss()
        }

        func imagePickerControllerDidCancel(_: UIImagePickerController) { parent.dismiss() }
    }
}
