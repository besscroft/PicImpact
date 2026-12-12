<h1 align="center">PicImpact</h1>

<p align="center">
  <a href="https://github.com/VoidLumi/PicImpact/blob/v4/LICENSE"><img src="https://img.shields.io/github/license/VoidLumi/PicImpact?style=flat-square" alt="License"></a>
  <a href="https://github.com/VoidLumi/PicImpact/tree/v4"><img src="https://img.shields.io/badge/version-v4-328657?style=flat-square" alt="Version 4"></a>
</p>

<p align="center">
  <a href="#简体中文">简体中文</a> | <a href="#english">English</a>
</p>

---

## 简体中文

PicImpact 是一个支持自部署的摄影作品展示网站。访客可以浏览公开照片和相册；管理员可以上传照片、管理图库、配置对象存储并备份数据。v4 使用 PostgreSQL 保存应用数据，照片和视频原件存储在 S3 兼容对象存储或 Cloudflare R2 中。

### 功能特性

- 瀑布流和单列图库布局，支持公开相册、图库分类和地图浏览。
- 支持照片、视频和 Live Photo；预览可查看拍摄信息、EXIF、直方图和色调分析。
- 后台提供照片上传与管理、相册管理、存储配置、任务中心和站点设置。
- 上传时生成 AVIF 预览图，保留原始照片和配对视频。
- 支持多个 S3 兼容或 Cloudflare R2 存储目标。
- 通过用户名和密码登录管理后台，支持 TOTP 双因素认证和 Passkey。
- 支持 v4 数据备份与恢复，并可导入 v3 Prisma 备份中的相册、照片记录和关联。

### 部署

使用 Docker 在自己的服务器上部署：

```shell
docker run -d --name picimpact --restart unless-stopped \
  -e DATABASE_URL='postgresql://picimpact:REPLACE_ME@db.example.com:5432/picimpact' \
  -e BETTER_AUTH_SECRET='REPLACE_WITH_A_LONG_RANDOM_SECRET' \
  -e BETTER_AUTH_URL='https://photos.example.com' \
  -p 127.0.0.1:8787:8787 \
  zzzvoid/picimpact:latest
```

| 环境变量 | 说明 |
| --- | --- |
| `DATABASE_URL` | PostgreSQL 数据库连接字符串。请替换为你的数据库地址和凭据。 |
| `BETTER_AUTH_SECRET` | 用于认证和会话安全的长随机密钥，请自行生成并妥善保管。 |
| `BETTER_AUTH_URL` | 网站对外访问的完整 URL，需与实际使用的域名一致。 |

PicImpact 也支持部署到 Cloudflare Workers。配置步骤和完整使用说明请见[文档](https://pic-docs.zzzvoid.com/)。

### 本地开发

需要 Node.js 24 或更高版本及 pnpm 9.15.9。

```shell
git clone -b v4 https://github.com/VoidLumi/PicImpact.git
cd PicImpact
pnpm install
pnpm run web:dev
```

首次启动前，在 `apps/web/.env` 或当前 shell 中设置 `DATABASE_URL`，并确保 PostgreSQL 可访问。开发服务器会先运行数据库迁移，再启动应用。更多环境配置和部署说明见 [Web 应用指南](apps/web/README.md)。

根目录命令：

```shell
pnpm run check       # 检查工作区
pnpm run web:test    # 运行 Web API 和后端测试
pnpm run docs:dev    # 本地运行文档站
```

## English

PicImpact is a self-hosted photography portfolio website. Visitors can browse published photos and albums; administrators can upload photos, manage the library, configure object storage, and back up data. Version 4 uses PostgreSQL for application data and stores original photos and videos in S3-compatible object storage or Cloudflare R2.

### Features

- Masonry and single-column gallery layouts, public albums, library browsing, and a photo map.
- Photo, video, and Live Photo support; previews include capture details, EXIF, histograms, and tone analysis.
- Admin tools for uploads, photo and album management, storage configuration, processing tasks, and site settings.
- AVIF previews generated during upload while original photos and paired videos are preserved.
- Multiple S3-compatible or Cloudflare R2 storage destinations.
- Username and password authentication with TOTP two-factor authentication and passkeys.
- Version 4 backup and restore, plus import of albums, photo records, and relations from v3 Prisma backups.

### Deployment

Deploy with Docker on your own server:

```shell
docker run -d --name picimpact --restart unless-stopped \
  -e DATABASE_URL='postgresql://picimpact:REPLACE_ME@db.example.com:5432/picimpact' \
  -e BETTER_AUTH_SECRET='REPLACE_WITH_A_LONG_RANDOM_SECRET' \
  -e BETTER_AUTH_URL='https://photos.example.com' \
  -p 127.0.0.1:8787:8787 \
  zzzvoid/picimpact:latest
```

| Variable | Description |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string. Replace it with your database address and credentials. |
| `BETTER_AUTH_SECRET` | A long, random secret used to secure authentication and sessions. Generate and store it securely. |
| `BETTER_AUTH_URL` | The full public URL of your site. It must match the domain visitors use. |

PicImpact also supports deployment to Cloudflare Workers. See the [documentation](https://pic-docs.zzzvoid.com/) for setup instructions and the full user guide.

### Local development

Requires Node.js 24 or later and pnpm 9.15.9.

```shell
git clone -b v4 https://github.com/VoidLumi/PicImpact.git
cd PicImpact
pnpm install
pnpm run web:dev
```

Before the first start, set `DATABASE_URL` in `apps/web/.env` or your shell and make sure PostgreSQL is reachable. The development server applies pending migrations before starting the app. See the [web application guide](apps/web/README.md) for configuration and deployment details.

```shell
pnpm run check       # Check the workspace
pnpm run web:test    # Run web API and backend tests
pnpm run docs:dev    # Run the documentation site locally
```
