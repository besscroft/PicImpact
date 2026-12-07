import Foundation
import Photos
import UIKit
import UniformTypeIdentifiers

struct OriginalResource: Encodable {
    let url: URL
    let name: String
    let mime: String
    let size: Int

    enum CodingKeys: String, CodingKey { case name, mime, size }
}

enum PhotoLibrary {
    static func export(_ identifier: String, to directory: URL) async throws -> (OriginalResource, OriginalResource) {
        let access = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
        guard access == .authorized || access == .limited else {
            throw ClientError.message("请在系统设置中允许 PicImpact 读取所选照片。")
        }
        guard let asset = PHAsset.fetchAssets(withLocalIdentifiers: [identifier], options: nil).firstObject,
              asset.mediaSubtypes.contains(.photoLive) else {
            throw ClientError.message("无法读取这张实况照片。使用有限访问时，请在系统设置中把它加入允许列表。")
        }
        let resources = PHAssetResource.assetResources(for: asset)
        guard let photo = resources.first(where: { $0.type == .photo }),
              let video = resources.first(where: { $0.type == .pairedVideo }) else {
            throw ClientError.message("这张实况照片没有可用的配对原件。")
        }
        let still = try await write(photo, role: "photo", to: directory)
        let motion = try await write(video, role: "video", to: directory)
        return (still, motion)
    }

    private static func write(_ resource: PHAssetResource, role: String, to directory: URL) async throws -> OriginalResource {
        let type = UTType(resource.uniformTypeIdentifier)
        let ext = type?.preferredFilenameExtension ?? ""
        guard role == "photo" ? ["heic", "heif", "jpg", "jpeg"].contains(ext) : ext == "mov",
              let mime = type?.preferredMIMEType else {
            throw ClientError.message("这张实况照片的原件格式不受支持。")
        }
        let url = directory.appendingPathComponent(role).appendingPathExtension(ext)
        let options = PHAssetResourceRequestOptions()
        options.isNetworkAccessAllowed = true
        try await PHAssetResourceManager.default().writeData(for: resource, toFile: url, options: options)
        let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        guard size > 0 else { throw ClientError.message("相册返回了空的原件。") }
        let original = (resource.originalFilename as NSString).lastPathComponent
        let name = (original as NSString).deletingPathExtension
        return OriginalResource(url: url, name: "\(name.isEmpty ? role : name).\(ext)", mime: mime, size: size)
    }

    static func save(photo: URL, video: URL) async throws {
        try await validate(photo: photo, video: video)
        let access = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        guard access == .authorized || access == .limited else {
            throw ClientError.message("请在系统设置中允许 PicImpact 添加照片。")
        }
        try await PHPhotoLibrary.shared().performChanges {
            let asset = PHAssetCreationRequest.forAsset()
            asset.addResource(with: .photo, fileURL: photo, options: nil)
            asset.addResource(with: .pairedVideo, fileURL: video, options: nil)
        }
    }

    private static func validate(photo: URL, video: URL) async throws {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            _ = PHLivePhoto.request(withResourceFileURLs: [photo, video], placeholderImage: nil, targetSize: .zero, contentMode: .default) { livePhoto, info in
                guard info[PHLivePhotoInfoIsDegradedKey] as? Bool != true else { return }
                if livePhoto != nil { continuation.resume() }
                else { continuation.resume(throwing: ClientError.message("苹果相册无法将这两份原件识别为一张实况照片。没有写入相册。")) }
            }
        }
    }
}
