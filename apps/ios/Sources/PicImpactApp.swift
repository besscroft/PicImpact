import PhotosUI
import SwiftUI

@main
struct PicImpactApp: App {
    var body: some Scene { WindowGroup { LivePhotoView() } }
}

@MainActor
struct LivePhotoView: View {
    @AppStorage("picimpact-site") private var site = ""
    @State private var username = ""
    @State private var password = ""
    @State private var code = ""
    @State private var client: TransferClient?
    @State private var signedIn = false
    @State private var needsCode = false
    @State private var albums: [AlbumChoice] = []
    @State private var storages: [StorageChoice] = []
    @State private var album = ""
    @State private var storage = ""
    @State private var selection: PhotosPickerItem?
    @State private var preview = ""
    @State private var uploaded: URL?
    @State private var pendingUpload: PendingUpload?
    @State private var uploadLink: LiveUploadLink?
    @State private var progress: String?
    @State private var notice: String?
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("https://picimpact.example.com", text: $site)
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .disabled(signedIn || needsCode)
                    if signedIn {
                        Button("退出登录", role: .destructive) { run("正在退出…") { try await signOut() } }
                    } else if needsCode {
                        TextField("6 位验证码", text: $code)
                            .textContentType(.oneTimeCode).keyboardType(.numberPad)
                        Button("验证并登录") { run("正在验证…") { try await verify() } }
                            .disabled(code.count != 6)
                        Button("返回登录") { resetSession() }
                    } else {
                        TextField("用户名", text: $username).textContentType(.username)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                        SecureField("密码", text: $password).textContentType(.password)
                        Button("登录以上传") { run("正在登录…") { try await signIn() } }
                            .disabled(site.isEmpty || username.isEmpty || password.isEmpty)
                    }
                } header: {
                    Text("PicImpact 站点")
                } footer: {
                    Text("上传和恢复私有实况照片需要登录；恢复公开照片只需分享链接。")
                }

                if let uploadLink, !signedIn, !needsCode, !matchesUploadSite(uploadLink) {
                    Section("网页上传请求") {
                        Text(uploadLink.site.absoluteString)
                            .textSelection(.enabled)
                        Button("使用此站点") {
                            site = uploadLink.site.absoluteString
                            username = ""
                            password = ""
                        }
                        Button("忽略", role: .cancel) { self.uploadLink = nil }
                    }
                }

                if signedIn {
                    Section {
                        Picker("相册", selection: $album) {
                            if album.isEmpty { Text(albums.isEmpty ? "无可用相册" : "请选择相册").tag("") }
                            ForEach(albums) { Text($0.name).tag($0.id) }
                        }
                        Picker("存储位置", selection: $storage) {
                            if storage.isEmpty { Text(storages.isEmpty ? "无可用存储" : "请选择存储位置").tag("") }
                            ForEach(storages) { Text($0.name).tag($0.id) }
                        }
                        PhotosPicker(selection: $selection, matching: .livePhotos, photoLibrary: .shared()) {
                            Label(selection == nil ? "从苹果相册选取" : "已选取 · 更换照片", systemImage: "livephoto")
                        }
                        Button(pendingUpload == nil ? "上传实况照片" : "重试上传") { run("正在读取实况原件…") { try await upload() } }
                            .disabled(selection == nil || album.isEmpty || storage.isEmpty)
                        if let uploaded {
                            ShareLink(item: uploaded) { Label("分享已上传的照片", systemImage: "square.and.arrow.up") }
                        }
                    } header: { Text("上传") }
                }

                Section {
                    TextField("粘贴照片分享链接", text: $preview)
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .accessibilityLabel("照片分享链接")
                    Button { run("正在下载两份原件…") { try await restore() } } label: {
                        Label("存回苹果相册", systemImage: "square.and.arrow.down")
                    }.disabled(preview.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                } header: { Text("恢复") } footer: { Text("照片和视频会合成相册里的一张实况照片，不会保存为两个独立文件。") }
            }
            .disabled(progress != nil)
            .safeAreaInset(edge: .bottom) {
                if let progress {
                    HStack(spacing: 12) { ProgressView(); Text(progress) }
                        .padding().frame(maxWidth: .infinity, alignment: .leading).background(.regularMaterial)
                } else if let notice {
                    Label(notice, systemImage: "checkmark.circle.fill").font(.footnote)
                        .padding().frame(maxWidth: .infinity, alignment: .leading).background(.regularMaterial)
                }
            }
            .navigationTitle("实况照片")
            .onChange(of: selection) { _, _ in pendingUpload = nil }
            .onChange(of: album) { _, _ in pendingUpload = nil }
            .onChange(of: storage) { _, _ in pendingUpload = nil }
            .alert("未完成", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
                Button("好", role: .cancel) { error = nil }
            } message: { Text(error ?? "") }
            .onOpenURL { incoming in
                if let link = LiveUploadLink(incoming) {
                    guard progress == nil else { return }
                    uploadLink = link
                    if signedIn {
                        if client?.site == link.site, let client {
                            run("正在检查网页的上传目标…") { try await loadChoices(client) }
                        } else {
                            error = "网页和当前登录的站点不同。退出当前站点后可继续。"
                        }
                    }
                    return
                }
                guard incoming.scheme == "picimpact", incoming.host == "live-photo",
                      let value = URLComponents(url: incoming, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "url" })?.value,
                      let url = URL(string: value), (try? PhotoLink(url)) != nil else { return }
                preview = value
            }
        }
    }

    private func run(_ message: String, operation: @escaping @MainActor () async throws -> Void) {
        guard progress == nil else { return }
        progress = message
        notice = nil
        Task { @MainActor in
            defer { progress = nil }
            do { try await operation() }
            catch { self.error = error.localizedDescription }
        }
    }

    private func signIn() async throws {
        guard let url = URL(string: site.trimmingCharacters(in: .whitespacesAndNewlines)) else {
            throw ClientError.message("请输入有效的站点地址。")
        }
        let connection = TransferClient(site: try PhotoLink.origin(url))
        defer { password = "" }
        needsCode = try await connection.signIn(username: username.trimmingCharacters(in: .whitespacesAndNewlines), password: password)
        client = connection
        if !needsCode { try await loadChoices(connection) }
    }

    private func verify() async throws {
        guard let client else { return }
        try await client.verify(code: code)
        needsCode = false
        code = ""
        try await loadChoices(client)
    }

    private func loadChoices(_ client: TransferClient) async throws {
        signedIn = true
        let (albums, choices) = try await client.choices()
        self.albums = albums
        storages = choices.data
        if let link = uploadLink, link.site == client.site {
            uploadLink = nil
            selection = nil
            pendingUpload = nil
            album = albums.contains(where: { $0.id == link.album }) ? link.album : ""
            storage = storages.contains(where: { $0.id == link.storage }) ? link.storage : ""
            guard !album.isEmpty, !storage.isEmpty else {
                throw ClientError.message("网页所选的相册或存储位置不可用，请在这里重新选择。")
            }
            notice = "已选用网页的上传目标，请从苹果相册选取实况照片。"
            return
        }
        album = albums.first?.id ?? ""
        storage = storages.contains(where: { $0.id == choices.defaultId }) ? choices.defaultId : storages.first?.id ?? ""
    }

    private func matchesUploadSite(_ link: LiveUploadLink) -> Bool {
        guard let value = URL(string: site.trimmingCharacters(in: .whitespacesAndNewlines)) else { return false }
        return (try? PhotoLink.origin(value)) == link.site
    }

    private func signOut() async throws {
        defer { resetSession() }
        try await client?.signOut()
    }

    private func resetSession() {
        client = nil
        signedIn = false
        needsCode = false
        code = ""
        selection = nil
        pendingUpload = nil
        uploaded = nil
        albums = []
        storages = []
        album = ""
        storage = ""
    }

    private func upload() async throws {
        guard let client, let destination = storages.first(where: { $0.id == storage }) else { return }
        guard let identifier = selection?.itemIdentifier else {
            throw ClientError.message("相册没有提供该照片的原件标识，请重新选取。")
        }
        if pendingUpload == nil {
            let directory = try temporaryDirectory()
            do {
                let (photo, video) = try await PhotoLibrary.export(identifier, to: directory)
                pendingUpload = PendingUpload(directory: directory, photo: photo, video: video, album: album, storage: destination)
            } catch {
                try? FileManager.default.removeItem(at: directory)
                throw error
            }
        }
        guard let pendingUpload else { return }
        uploaded = try await client.upload(pendingUpload) { progress = $0 }
        self.pendingUpload = nil
        preview = uploaded?.absoluteString ?? ""
        selection = nil
        notice = "已上传实况照片。"
    }

    private func restore() async throws {
        guard let url = URL(string: preview.trimmingCharacters(in: .whitespacesAndNewlines)) else {
            throw ClientError.message("分享链接无效。")
        }
        let link = try PhotoLink(url)
        let connection = client?.site == link.site ? client! : TransferClient(site: link.site)
        let directory = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let (photo, video) = try await connection.originals(for: link.id, in: directory)
        progress = "正在验证配对并写入相册…"
        try await PhotoLibrary.save(photo: photo, video: video)
        notice = "已存回苹果相册。"
    }

    private func temporaryDirectory() throws -> URL {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
        return directory
    }
}
