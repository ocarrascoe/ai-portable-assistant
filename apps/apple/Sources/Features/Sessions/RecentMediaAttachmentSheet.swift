import AipaCore
import Photos
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

/// Compact attachment sheet showing the user's most recent photos and screenshots
/// for one-tap attachment, plus quick actions for Gallery, Camera, and Files.
struct RecentMediaAttachmentSheet: View {
    let palette: AipaPalette
    let onAttach: (PendingAttachment) -> Void
    let onOpenGallery: () -> Void
    let onOpenCamera: () -> Void
    let onOpenFiles: () -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(\.locale) private var locale

    private var lang: AppLanguage {
        locale.language.languageCode?.identifier == "es" ? .es : .en
    }
    @State private var authStatus: PHAuthorizationStatus = .notDetermined
    @State private var assets: [PHAsset] = []
    @State private var loadingAssetId: String?
    @State private var errorMessage: String?

    private let maxBytes = 50 * 1024 * 1024

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 16) {
                recentStripSection

                VStack(spacing: 10) {
                    actionRow(
                        title: lang.tr("Galeria completa (fotos y videos)", "Full library (photos & videos)"),
                        icon: "photo.on.rectangle.angled",
                        tint: palette.accentPrimary
                    ) {
                        dismiss()
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                            onOpenGallery()
                        }
                    }

                    #if canImport(UIKit)
                    if UIImagePickerController.isSourceTypeAvailable(.camera) {
                        actionRow(
                            title: lang.tr("Camara", "Camera"),
                            icon: "camera.fill",
                            tint: palette.accentWarm
                        ) {
                            dismiss()
                            DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                                onOpenCamera()
                            }
                        }
                    }
                    #endif

                    actionRow(
                        title: lang.tr("Archivo o documento", "File or document"),
                        icon: "doc.fill",
                        tint: palette.textPrimary
                    ) {
                        dismiss()
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                            onOpenFiles()
                        }
                    }
                }
                .padding(.horizontal, 16)

                if let errorMessage {
                    Text(errorMessage)
                        .font(.caption)
                        .foregroundStyle(palette.error)
                        .padding(.horizontal, 16)
                }

                Spacer(minLength: 0)
            }
            .padding(.top, 12)
            .background(palette.background)
            .navigationTitle(lang.tr("Adjuntar", "Attach"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(lang.tr("Cerrar", "Close")) { dismiss() }
                }
            }
            .task {
                await loadRecentAssets()
            }
        }
        .presentationDetents([.medium])
        .presentationDragIndicator(.visible)
    }

    @ViewBuilder
    private var recentStripSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(lang.tr("Recientes", "Recent"))
                .font(.caption.weight(.semibold))
                .foregroundStyle(palette.textSecondary)
                .padding(.horizontal, 16)

            if authStatus == .authorized || authStatus == .limited {
                if assets.isEmpty {
                    Text(lang.tr("No hay fotos recientes disponibles.", "No recent photos available."))
                        .font(.footnote)
                        .foregroundStyle(palette.textSecondary)
                        .padding(.horizontal, 16)
                } else {
                    ScrollView(.horizontal) {
                        HStack(spacing: 10) {
                            ForEach(assets, id: \.localIdentifier) { asset in
                                RecentAssetThumbnailButton(
                                    asset: asset,
                                    isLoading: loadingAssetId == asset.localIdentifier,
                                    palette: palette
                                ) {
                                    Task { await attachAsset(asset) }
                                }
                            }
                        }
                        .padding(.horizontal, 16)
                    }
                    .scrollIndicators(.hidden)
                }
            } else if authStatus == .notDetermined {
                Button {
                    Task { await requestAccessAndLoad() }
                } label: {
                    Label(lang.tr("Mostrar capturas y fotos recientes", "Show recent screenshots & photos"), systemImage: "photo.badge.plus")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(.black)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .background(palette.accentPrimary, in: .rect(cornerRadius: 12))
                }
                .buttonStyle(.plain)
                .padding(.horizontal, 16)
            } else {
                Text(lang.tr("Permiso de galeria desactivado. Usa \"Galeria completa\" o activalo en Ajustes.", "Photo library permission is off. Use \"Full library\" or enable it in Settings."))
                    .font(.caption)
                    .foregroundStyle(palette.textSecondary)
                    .padding(.horizontal, 16)
            }
        }
    }

    private func actionRow(title: String, icon: String, tint: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: icon)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(tint)
                    .frame(width: 28)
                Text(title)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(palette.textPrimary)
                Spacer()
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.textSecondary)
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 48)
            .background(palette.card, in: .rect(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    private func loadRecentAssets() async {
        let status = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        authStatus = status
        if status == .notDetermined {
            let next = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
            authStatus = next
        }
        guard authStatus == .authorized || authStatus == .limited else { return }
        fetchTopAssets()
    }

    private func requestAccessAndLoad() async {
        let next = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
        authStatus = next
        guard authStatus == .authorized || authStatus == .limited else { return }
        fetchTopAssets()
    }

    private func fetchTopAssets() {
        let options = PHFetchOptions()
        options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
        options.fetchLimit = 20
        options.predicate = NSPredicate(
            format: "mediaType == %d OR mediaType == %d",
            PHAssetMediaType.image.rawValue,
            PHAssetMediaType.video.rawValue
        )
        let result = PHAsset.fetchAssets(with: options)
        var collected: [PHAsset] = []
        collected.reserveCapacity(result.count)
        result.enumerateObjects { asset, _, _ in
            collected.append(asset)
        }
        assets = collected
    }

    private func attachAsset(_ asset: PHAsset) async {
        loadingAssetId = asset.localIdentifier
        errorMessage = nil
        defer { loadingAssetId = nil }

        if asset.mediaType == .video {
            guard let loaded = await loadVideoData(for: asset) else {
                errorMessage = lang.tr("No se pudo cargar el video seleccionado.", "Could not load the selected video.")
                return
            }
            guard loaded.data.count <= maxBytes else {
                errorMessage = lang.tr("El video supera el limite de 50 MB.", "The video exceeds the 50 MB limit.")
                return
            }
            let filename = "video-\(Int(Date().timeIntervalSince1970)).\(loaded.ext)"
            onAttach(
                PendingAttachment(
                    filename: filename,
                    mimeType: loaded.mimeType,
                    data: loaded.data,
                    iconName: "video.fill"
                )
            )
            dismiss()
            return
        }

        let loaded = await loadImageData(for: asset)
        guard let data = loaded else {
            errorMessage = lang.tr("No se pudo cargar la imagen seleccionada.", "Could not load the selected image.")
            return
        }
        guard data.count <= maxBytes else {
            errorMessage = lang.tr("La imagen supera el limite de 50 MB.", "The image exceeds the 50 MB limit.")
            return
        }
        let isScreenshot = asset.mediaSubtypes.contains(.photoScreenshot)
        let prefix = isScreenshot ? "screenshot" : "photo"
        let filename = "\(prefix)-\(Int(Date().timeIntervalSince1970)).jpg"
        onAttach(
            PendingAttachment(
                filename: filename,
                mimeType: "image/jpeg",
                data: data,
                iconName: isScreenshot ? "rectangle.dashed" : "photo.fill"
            )
        )
        dismiss()
    }

    private func loadImageData(for asset: PHAsset) async -> Data? {
        await withCheckedContinuation { continuation in
            let options = PHImageRequestOptions()
            options.isNetworkAccessAllowed = true
            options.deliveryMode = .highQualityFormat
            options.isSynchronous = false
            PHImageManager.default().requestImageDataAndOrientation(for: asset, options: options) { data, _, _, _ in
                continuation.resume(returning: data)
            }
        }
    }

    private func loadVideoData(for asset: PHAsset) async -> (data: Data, ext: String, mimeType: String)? {
        await withCheckedContinuation { continuation in
            let options = PHVideoRequestOptions()
            options.isNetworkAccessAllowed = true
            options.deliveryMode = .automatic
            PHImageManager.default().requestAVAsset(forVideo: asset, options: options) { avAsset, _, _ in
                guard let urlAsset = avAsset as? AVURLAsset else {
                    continuation.resume(returning: nil)
                    return
                }
                let ext = urlAsset.url.pathExtension.isEmpty ? "mov" : urlAsset.url.pathExtension.lowercased()
                let mimeType = (ext == "mp4" || ext == "m4v") ? "video/mp4" : "video/quicktime"
                guard let data = try? Data(contentsOf: urlAsset.url, options: .mappedIfSafe) else {
                    continuation.resume(returning: nil)
                    return
                }
                continuation.resume(returning: (data, ext, mimeType))
            }
        }
    }
}

private func formatDuration(_ seconds: TimeInterval) -> String {
    let total = max(0, Int(seconds.rounded()))
    let mins = total / 60
    let secs = total % 60
    return String(format: "%d:%02d", mins, secs)
}

private struct RecentAssetThumbnailButton: View {
    let asset: PHAsset
    let isLoading: Bool
    let palette: AipaPalette
    let onTap: () -> Void

    #if canImport(UIKit)
    @State private var thumbnail: UIImage?
    #endif
    @Environment(\.locale) private var locale

    private var lang: AppLanguage {
        locale.language.languageCode?.identifier == "es" ? .es : .en
    }

    var body: some View {
        Button(action: onTap) {
            ZStack {
                #if canImport(UIKit)
                if let thumbnail {
                    Image(uiImage: thumbnail)
                        .resizable()
                        .scaledToFill()
                        .frame(width: 94, height: 94)
                        .clipped()
                } else {
                    palette.elevated
                        .frame(width: 94, height: 94)
                }
                #else
                palette.elevated
                    .frame(width: 94, height: 94)
                #endif

                if isLoading {
                    Color.black.opacity(0.45)
                    ProgressView()
                        .tint(.white)
                }
            }
            .frame(width: 94, height: 94)
            .clipShape(.rect(cornerRadius: 14))
            .overlay(alignment: .bottomLeading) {
                if asset.mediaType == .video {
                    HStack(spacing: 3) {
                        Image(systemName: "play.fill")
                            .font(.system(size: 8, weight: .bold))
                        Text(formatDuration(asset.duration))
                            .font(.caption2.weight(.semibold))
                    }
                    .foregroundStyle(.white)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(.black.opacity(0.70), in: Capsule())
                    .padding(5)
                } else if asset.mediaSubtypes.contains(.photoScreenshot) {
                    Text(lang.tr("Captura", "Screenshot"))
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(.black.opacity(0.65), in: Capsule())
                        .padding(5)
                }
            }
            .overlay(
                RoundedRectangle(cornerRadius: 14)
                    .stroke(palette.border, lineWidth: 1)
            )
        }
        .buttonStyle(.plain)
        .disabled(isLoading)
        .accessibilityLabel(
            asset.mediaType == .video
                ? lang.tr("Adjuntar video reciente", "Attach recent video")
                : (asset.mediaSubtypes.contains(.photoScreenshot) ? lang.tr("Adjuntar captura reciente", "Attach recent screenshot") : lang.tr("Adjuntar foto reciente", "Attach recent photo"))
        )
        .task(id: asset.localIdentifier) {
            #if canImport(UIKit)
            let options = PHImageRequestOptions()
            options.isNetworkAccessAllowed = true
            options.deliveryMode = .opportunistic
            PHImageManager.default().requestImage(
                for: asset,
                targetSize: CGSize(width: 220, height: 220),
                contentMode: .aspectFill,
                options: options
            ) { image, _ in
                if let image {
                    Task { @MainActor in self.thumbnail = image }
                }
            }
            #endif
        }
    }
}
