import AipaCore
import AVFoundation
import CoreImage.CIFilterBuiltins
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

struct DeviceTransferExportSheet: View {
    @Bindable var store: AppStore
    @Environment(\.dismiss) private var dismiss
    @State private var transferURI: String?
    @State private var exportError: String?

    private var palette: AipaPalette { store.palette }

    var body: some View {
        NavigationStack {
            BiometricGateView(
                title: store.language.tr("Compartir configuracion", "Share configuration"),
                subtitle: store.language.tr(
                    "Se incluyen tus tokens de acceso. Confirma con Face ID o codigo para generar el QR.",
                    "Includes your broker access tokens. Confirm with Face ID or passcode to generate the QR."
                ),
                palette: palette
            ) {
                ScrollView {
                    VStack(spacing: 18) {
                        if let transferURI {
                            Text(store.language.tr(
                                "Escanea este QR desde otro iPhone o iPad (Ajustes o Configuracion inicial) para copiar todos tus perfiles, tokens, tema, idioma y accesos rapidos.",
                                "Scan this QR from another iPhone or iPad (Settings or initial setup) to copy all profiles, tokens, theme, language, and quick prompts."
                            ))
                            .font(.subheadline)
                            .foregroundStyle(palette.textSecondary)
                            .multilineTextAlignment(.center)

                            #if canImport(UIKit)
                            if transferURI.utf8.count <= 2600, let qr = makeQRCodeImage(from: transferURI) {
                                Image(uiImage: qr)
                                    .interpolation(.none)
                                    .resizable()
                                    .scaledToFit()
                                    .frame(maxWidth: 260, maxHeight: 260)
                                    .padding(18)
                                    .background(Color.white, in: .rect(cornerRadius: 20))
                            } else {
                                Text(store.language.tr(
                                    "La configuracion es grande para un solo QR. Usa \"Copiar enlace\" para pasarla por AirDrop o portapapeles.",
                                    "Configuration is too large for one QR code. Use \"Copy link\" to send via AirDrop or clipboard."
                                ))
                                .font(.caption)
                                .foregroundStyle(palette.waiting)
                                .multilineTextAlignment(.center)
                                .padding()
                                .background(palette.card, in: .rect(cornerRadius: 14))
                            }
                            #endif

                            ClipboardButton(
                                label: store.language.tr("Copiar enlace de transferencia", "Copy transfer link"),
                                value: transferURI,
                                palette: palette
                            )

                            Label(
                                store.language.tr(
                                    "No compartas este QR con terceros: da acceso a tus brokers.",
                                    "Do not share this QR with others: it grants access to your brokers."
                                ),
                                systemImage: "exclamationmark.shield.fill"
                            )
                            .font(.caption)
                            .foregroundStyle(palette.waiting)
                            .multilineTextAlignment(.center)
                            .padding(.top, 4)
                        } else if let exportError {
                            Text(exportError)
                                .font(.subheadline)
                                .foregroundStyle(palette.error)
                        } else {
                            ProgressView()
                        }
                    }
                    .padding(20)
                }
                .background(palette.background)
                .task {
                    do {
                        transferURI = try store.exportDeviceTransferURI()
                    } catch {
                        exportError = error.localizedDescription
                    }
                }
            }
            .navigationTitle(store.language.tr("Transferir a dispositivo", "Transfer to device"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(store.language.tr("Listo", "Done")) { dismiss() }
                }
            }
        }
    }

    #if canImport(UIKit)
    private func makeQRCodeImage(from string: String) -> UIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(string.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage else { return nil }
        let scaled = output.transformed(by: CGAffineTransform(scaleX: 10, y: 10))
        let context = CIContext()
        guard let cgImage = context.createCGImage(scaled, from: scaled.extent) else { return nil }
        return UIImage(cgImage: cgImage)
    }
    #endif
}

struct QRCodeScannerSheet: View {
    let lang: AppLanguage
    let palette: AipaPalette
    let onCode: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var cameraError: String?

    var body: some View {
        NavigationStack {
            ZStack {
                Color.black.ignoresSafeArea()
                #if os(iOS) && !targetEnvironment(simulator)
                if let cameraError {
                    Text(cameraError)
                        .font(.subheadline)
                        .foregroundStyle(.white)
                        .multilineTextAlignment(.center)
                        .padding(24)
                } else {
                    CameraQRScannerRepresentable(
                        onCode: { code in
                            onCode(code)
                            dismiss()
                        },
                        onError: { msg in
                            cameraError = msg
                        }
                    )
                    .ignoresSafeArea()

                    RoundedRectangle(cornerRadius: 20)
                        .stroke(palette.accentPrimary, lineWidth: 2.5)
                        .frame(width: 240, height: 240)
                        .allowsHitTesting(false)
                }
                #else
                Text(lang.tr(
                    "Escaner de camara disponible solo en dispositivo fisico. Usa \"Pegar enlace\".",
                    "Camera scanner is only available on a physical device. Use \"Paste link\" instead."
                ))
                .font(.subheadline)
                .foregroundStyle(.white)
                .multilineTextAlignment(.center)
                .padding(24)
                #endif
            }
            .navigationTitle(lang.tr("Escanear QR", "Scan QR"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(lang.tr("Cancelar", "Cancel")) { dismiss() }
                }
            }
        }
    }
}

#if os(iOS) && !targetEnvironment(simulator)
private struct CameraQRScannerRepresentable: UIViewControllerRepresentable {
    let onCode: (String) -> Void
    let onError: (String) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onCode: onCode) }

    func makeUIViewController(context: Context) -> UIViewController {
        let vc = UIViewController()
        vc.view.backgroundColor = .black

        let session = AVCaptureSession()
        guard let device = AVCaptureDevice.default(for: .video),
              let input = try? AVCaptureDeviceInput(device: device),
              session.canAddInput(input) else {
            DispatchQueue.main.async { onError("Camera unavailable.") }
            return vc
        }
        session.addInput(input)

        let output = AVCaptureMetadataOutput()
        guard session.canAddOutput(output) else {
            DispatchQueue.main.async { onError("QR metadata output unavailable.") }
            return vc
        }
        session.addOutput(output)
        output.setMetadataObjectsDelegate(context.coordinator, queue: .main)
        output.metadataObjectTypes = [.qr]

        let preview = AVCaptureVideoPreviewLayer(session: session)
        preview.frame = vc.view.bounds
        preview.videoGravity = .resizeAspectFill
        vc.view.layer.addSublayer(preview)
        context.coordinator.previewLayer = preview
        context.coordinator.session = session

        DispatchQueue.global(qos: .userInitiated).async {
            session.startRunning()
        }
        return vc
    }

    func updateUIViewController(_ uiViewController: UIViewController, context: Context) {
        context.coordinator.previewLayer?.frame = uiViewController.view.bounds
    }

    static func dismantleUIViewController(_ uiViewController: UIViewController, coordinator: Coordinator) {
        coordinator.session?.stopRunning()
    }

    final class Coordinator: NSObject, AVCaptureMetadataOutputObjectsDelegate {
        let onCode: (String) -> Void
        var session: AVCaptureSession?
        var previewLayer: AVCaptureVideoPreviewLayer?
        private var didEmit = false

        init(onCode: @escaping (String) -> Void) { self.onCode = onCode }

        func metadataOutput(
            _ output: AVCaptureMetadataOutput,
            didOutput metadataObjects: [AVMetadataObject],
            from connection: AVCaptureConnection
        ) {
            guard !didEmit,
                  let obj = metadataObjects.first as? AVMetadataMachineReadableCodeObject,
                  obj.type == .qr,
                  let value = obj.stringValue else { return }
            didEmit = true
            session?.stopRunning()
            onCode(value)
        }
    }
}
#endif
