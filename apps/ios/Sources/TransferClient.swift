import Foundation

enum ClientError: LocalizedError {
    case message(String)

    var errorDescription: String? {
        switch self { case .message(let text): return text }
    }
}

struct PhotoLink {
    let site: URL
    let id: String

    init(_ value: URL) throws {
        let parts = value.path.split(separator: "/")
        guard parts.count == 2, parts[0] == "preview", !parts[1].isEmpty,
              parts[1] != ".", parts[1] != "..", parts[1].utf8.count <= 128 else {
            throw ClientError.message("请输入 PicImpact 的照片分享链接。")
        }
        site = try Self.origin(value)
        id = String(parts[1])
    }

    static func origin(_ value: URL) throws -> URL {
        guard var parts = URLComponents(url: value, resolvingAgainstBaseURL: false),
              parts.scheme?.lowercased() == "https", let host = parts.host, !host.isEmpty,
              parts.user == nil, parts.password == nil else {
            throw ClientError.message("请输入有效的 HTTPS 地址。")
        }
        parts.scheme = "https"
        parts.host = host.lowercased()
        if parts.port == 443 { parts.port = nil }
        parts.path = ""
        parts.query = nil
        parts.fragment = nil
        guard let origin = parts.url else { throw ClientError.message("地址无效。") }
        return origin
    }
}

struct LiveUploadLink {
    let site: URL
    let album: String
    let storage: String

    init?(_ incoming: URL) {
        guard incoming.scheme == "picimpact", incoming.host == "upload-live-photo",
              let query = URLComponents(url: incoming, resolvingAgainstBaseURL: false)?.queryItems,
              let value = query.first(where: { $0.name == "site" })?.value,
              let url = URL(string: value), let site = try? PhotoLink.origin(url),
              let album = query.first(where: { $0.name == "album" })?.value, !album.isEmpty,
              let storage = query.first(where: { $0.name == "storage" })?.value, !storage.isEmpty else { return nil }
        self.site = site
        self.album = album
        self.storage = storage
    }
}

private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

private struct Envelope<Value: Decodable>: Decodable { let data: Value }
private struct ErrorPayload: Decodable { let message: String? }
private struct LoginResult: Decodable { let twoFactorRedirect: Bool? }
private struct LoginBody: Encodable { let username: String; let password: String }
private struct CodeBody: Encodable { let code: String }
private struct EmptyBody: Encodable {}
private struct Manifest: Decodable { let photoExtension: String; let videoExtension: String }

struct AlbumChoice: Decodable, Identifiable {
    let album_value: String
    let name: String
    var id: String { album_value }
}

struct StorageChoice: Decodable, Identifiable {
    let id: String
    let name: String
    let managed: Bool
}

struct StorageChoices: Decodable { let data: [StorageChoice]; let defaultId: String }

private struct ManagedAuthorization: Decodable {
    struct Target: Decodable { let url: URL; let headers: [String: String]? }
    let id: String
    let original: Target
    let video: Target
}

private struct AuthorizeBody: Encodable { let provider: String; let file: OriginalResource; let video: OriginalResource }
private struct ConfirmBody: Encodable { let album: String }
private struct UploadedObject: Decodable {
    struct ObjectKey: Decodable { let key: String }
    let object: ObjectKey
}
private struct PairBody: Encodable {
    let id: String
    let album: String
    let storage: String
    let photoKey: String
    let videoKey: String
    let image_name: String
}

@MainActor
final class PendingUpload {
    let directory: URL
    let photo: OriginalResource
    let video: OriginalResource
    let album: String
    let storage: StorageChoice
    let compatibleID = UUID().uuidString.lowercased()
    fileprivate var photoKey: String?
    fileprivate var videoKey: String?
    fileprivate var authorization: ManagedAuthorization?
    fileprivate var expiresAt = Date.distantPast
    fileprivate var originalUploaded = false
    fileprivate var videoUploaded = false

    init(directory: URL, photo: OriginalResource, video: OriginalResource, album: String, storage: StorageChoice) {
        self.directory = directory
        self.photo = photo
        self.video = video
        self.album = album
        self.storage = storage
    }

    deinit { try? FileManager.default.removeItem(at: directory) }
}

@MainActor
final class TransferClient {
    let site: URL
    private let session: URLSession
    private let objectSession: URLSession

    init(site: URL) {
        self.site = site
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForResource = 900
        session = URLSession(configuration: config, delegate: NoRedirects(), delegateQueue: nil)
        let objectConfig = URLSessionConfiguration.ephemeral
        objectConfig.httpShouldSetCookies = false
        objectConfig.httpCookieStorage = nil
        objectConfig.timeoutIntervalForResource = 900
        objectSession = URLSession(configuration: objectConfig, delegate: NoRedirects(), delegateQueue: nil)
    }

    deinit {
        session.invalidateAndCancel()
        objectSession.invalidateAndCancel()
    }

    func signIn(username: String, password: String) async throws -> Bool {
        let data = try await post(["api", "auth", "sign-in", "username"], LoginBody(username: username, password: password))
        return try JSONDecoder().decode(LoginResult.self, from: data).twoFactorRedirect == true
    }

    func verify(code: String) async throws {
        _ = try await post(["api", "auth", "two-factor", "verify-totp"], CodeBody(code: code))
    }

    func signOut() async throws { _ = try await post(["api", "auth", "sign-out"], EmptyBody()) }

    func choices() async throws -> ([AlbumChoice], StorageChoices) {
        async let albumData = fetch(["api", "albums"])
        async let storageData = fetch(["api", "photos", "upload-storages"])
        let albums = try await JSONDecoder().decode(Envelope<[AlbumChoice]>.self, from: albumData).data
        let storages = try await JSONDecoder().decode(StorageChoices.self, from: storageData)
        return (albums, storages)
    }

    func upload(_ pending: PendingUpload, move: (String) -> Void) async throws -> URL {
        let id: String
        if pending.storage.managed {
            if pending.expiresAt <= Date() && !(pending.originalUploaded && pending.videoUploaded) {
                let data = try await post(["api", "photos", "uploads", "authorize"], AuthorizeBody(provider: pending.storage.id, file: pending.photo, video: pending.video))
                pending.authorization = try JSONDecoder().decode(ManagedAuthorization.self, from: data)
                pending.expiresAt = Date().addingTimeInterval(25 * 60)
                pending.originalUploaded = false
                pending.videoUploaded = false
            }
            guard let authorization = pending.authorization else { throw ClientError.message("无法创建上传会话。") }
            if !pending.originalUploaded {
                move("正在上传照片原件…")
                try await put(pending.photo, to: authorization.original)
                pending.originalUploaded = true
            }
            if !pending.videoUploaded {
                move("正在上传配对视频…")
                try await put(pending.video, to: authorization.video)
                pending.videoUploaded = true
            }
            id = authorization.id
            move("正在确认实况照片…")
            do {
                _ = try await post(["api", "photos", "uploads", id, "confirm"], ConfirmBody(album: pending.album))
            } catch let error as HTTPFailure where error.status == 409 {
                pending.expiresAt = .distantPast
                pending.originalUploaded = false
                pending.videoUploaded = false
                throw error
            }
        } else {
            if pending.photoKey == nil {
                move("正在上传照片原件…")
                pending.photoKey = try await multipart(pending.photo, storage: pending.storage.id, directory: pending.directory)
            }
            if pending.videoKey == nil {
                move("正在上传配对视频…")
                pending.videoKey = try await multipart(pending.video, storage: pending.storage.id, directory: pending.directory)
            }
            guard let photoKey = pending.photoKey, let videoKey = pending.videoKey else { throw ClientError.message("实况照片缺少原件。") }
            id = pending.compatibleID
            move("正在确认实况照片…")
            do {
                _ = try await post(["api", "photos", "live-photos"], PairBody(id: id, album: pending.album, storage: pending.storage.id, photoKey: photoKey, videoKey: videoKey, image_name: pending.photo.name))
            } catch let error as HTTPFailure where error.status == 409 {
                pending.photoKey = nil
                pending.videoKey = nil
                throw error
            }
        }
        return endpoint(["preview", id])
    }

    func originals(for id: String, in directory: URL) async throws -> (URL, URL) {
        let path = ["api", "live-photos", id]
        let manifest = try JSONDecoder().decode(Manifest.self, from: await fetch(path))
        guard ["heic", "heif", "jpg"].contains(manifest.photoExtension), manifest.videoExtension == "mov" else {
            throw ClientError.message("服务器返回了无法识别的配对原件。")
        }
        async let photo = download(path + ["photo"], to: directory.appendingPathComponent("photo.\(manifest.photoExtension)"))
        async let video = download(path + ["video"], to: directory.appendingPathComponent("video.mov"))
        return try await (photo, video)
    }

    private func endpoint(_ path: [String]) -> URL { path.reduce(site) { $0.appendingPathComponent($1) } }

    private func fetch(_ path: [String]) async throws -> Data {
        let (data, response) = try await session.data(from: endpoint(path))
        try check(response, data: data)
        return data
    }

    private func post<Body: Encodable>(_ path: [String], _ body: Body) async throws -> Data {
        var request = URLRequest(url: endpoint(path))
        request.httpMethod = "POST"
        request.setValue(site.absoluteString, forHTTPHeaderField: "Origin")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(body)
        let (data, response) = try await session.data(for: request)
        try check(response, data: data)
        return data
    }

    private func put(_ file: OriginalResource, to target: ManagedAuthorization.Target) async throws {
        _ = try PhotoLink.origin(target.url)
        var request = URLRequest(url: target.url)
        request.httpMethod = "PUT"
        for (key, value) in target.headers ?? [:] { request.setValue(value, forHTTPHeaderField: key) }
        let (data, response) = try await objectSession.upload(for: request, fromFile: file.url)
        if (response as? HTTPURLResponse)?.statusCode == 412 && target.headers?["If-None-Match"] == "*" { return }
        try check(response, data: data)
    }

    private func multipart(_ file: OriginalResource, storage: String, directory: URL) async throws -> String {
        let boundary = UUID().uuidString
        let body = directory.appendingPathComponent("\(boundary).multipart")
        let safeName = file.name.components(separatedBy: CharacterSet(charactersIn: "\"\\\r\n")).joined(separator: "_")
        let prefix = "--\(boundary)\r\nContent-Disposition: form-data; name=\"storage\"\r\n\r\n\(storage)\r\n"
            + "--\(boundary)\r\nContent-Disposition: form-data; name=\"persist\"\r\n\r\n0\r\n"
            + "--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(safeName)\"\r\nContent-Type: \(file.mime)\r\n\r\n"
        defer { try? FileManager.default.removeItem(at: body) }
        try Data(prefix.utf8).write(to: body)
        let writer = try FileHandle(forWritingTo: body)
        let reader = try FileHandle(forReadingFrom: file.url)
        defer { try? writer.close(); try? reader.close() }
        try writer.seekToEnd()
        while let data = try reader.read(upToCount: 256 * 1024), !data.isEmpty { try writer.write(contentsOf: data) }
        try writer.write(contentsOf: Data("\r\n--\(boundary)--\r\n".utf8))
        var request = URLRequest(url: endpoint(["api", "photos", "upload"]))
        request.httpMethod = "POST"
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        let (data, response) = try await session.upload(for: request, fromFile: body)
        try check(response, data: data)
        return try JSONDecoder().decode(UploadedObject.self, from: data).object.key
    }

    private func download(_ path: [String], to file: URL) async throws -> URL {
        let (temporary, response) = try await session.download(from: endpoint(path))
        defer { try? FileManager.default.removeItem(at: temporary) }
        try check(response)
        try FileManager.default.moveItem(at: temporary, to: file)
        return file
    }

    private func check(_ response: URLResponse, data: Data? = nil) throws {
        guard let response = response as? HTTPURLResponse else { throw ClientError.message("无效的服务器响应。") }
        guard (200...299).contains(response.statusCode) else {
            let message = data.flatMap { try? JSONDecoder().decode(ErrorPayload.self, from: $0) }?.message
            throw HTTPFailure(status: response.statusCode, message: message ?? "请求失败（HTTP \(response.statusCode)）。")
        }
    }
}

private struct HTTPFailure: LocalizedError {
    let status: Int
    let message: String
    var errorDescription: String? { message }
}
