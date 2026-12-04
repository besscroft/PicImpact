import { HomeLayout } from "fumadocs-ui/layouts/home";
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Cloud,
  Container,
  HardDrive,
  ImageUp,
  Images,
  LayoutDashboard,
  ListTodo,
  Network,
  Settings,
  ShieldCheck,
  SquareStack,
} from "lucide-react";
import { Link, redirect } from "react-router";
import { i18n, isDocsLocale } from "@/lib/i18n";
import { baseOptions } from "@/lib/layout.shared";
import { appName, getDocsUrl, getHomeUrl, repositoryUrl } from "@/lib/shared";
import type { Route } from "./+types/home";
import "./home.css";

const deploymentGuides = [
  {
    slug: "cloudflare",
    icon: Cloud,
    title: { "zh-CN": "Cloudflare Workers", en: "Cloudflare Workers" },
    description: {
      "zh-CN": "从 Git 部署，通过 Hyperdrive 连接 PostgreSQL。",
      en: "Deploy from Git and connect to PostgreSQL through Hyperdrive.",
    },
    color: "text-orange-700 dark:text-orange-400",
  },
  {
    slug: "docker",
    icon: Container,
    title: { "zh-CN": "Docker", en: "Docker" },
    description: {
      "zh-CN": "拉取发布镜像，直接在自己的服务器上运行。",
      en: "Pull the published image and run it on your own server.",
    },
    color: "text-sky-700 dark:text-sky-400",
  },
  {
    slug: "1panel",
    icon: Network,
    title: { "zh-CN": "1Panel 反向代理", en: "1Panel Reverse Proxy" },
    description: {
      "zh-CN": "使用 1Panel 的 OpenResty（Nginx），将 HTTPS 域名指向 Docker 容器。",
      en: "Use OpenResty (Nginx) in 1Panel to serve your Docker container over HTTPS.",
    },
    color: "text-teal-700 dark:text-teal-400",
  },
];

const featureGuides = [
  {
    slug: "dashboard",
    icon: LayoutDashboard,
    title: { "zh-CN": "概览", en: "Dashboard" },
    description: {
      "zh-CN": "查看图库统计和最近上传。",
      en: "See gallery stats and recent uploads.",
    },
  },
  {
    slug: "upload",
    icon: ImageUp,
    title: { "zh-CN": "上传图片", en: "Uploads" },
    description: {
      "zh-CN": "选择存储和相册，批量上传。",
      en: "Choose a storage target and album for batch uploads.",
    },
  },
  {
    slug: "photos",
    icon: Images,
    title: { "zh-CN": "图片管理", en: "Photo Management" },
    description: {
      "zh-CN": "筛选、编辑照片，批量管理可见性。",
      en: "Filter, edit, and control photo visibility in bulk.",
    },
  },
  {
    slug: "albums",
    icon: SquareStack,
    title: { "zh-CN": "相册", en: "Albums" },
    description: {
      "zh-CN": "创建相册，设置排序和公开状态。",
      en: "Create albums, set their order, and choose which to publish.",
    },
  },
  {
    slug: "tasks",
    icon: ListTodo,
    title: { "zh-CN": "任务中心", en: "Task Center" },
    description: {
      "zh-CN": "跟踪 EXIF 提取和图片压缩任务。",
      en: "Track EXIF extraction and image compression jobs.",
    },
  },
  {
    slug: "storage",
    icon: HardDrive,
    title: { "zh-CN": "存储管理", en: "Storage" },
    description: {
      "zh-CN": "配置 S3 兼容存储或 Cloudflare R2。",
      en: "Configure S3-compatible storage or Cloudflare R2.",
    },
  },
  {
    slug: "settings",
    icon: Settings,
    title: { "zh-CN": "配置", en: "Settings" },
    description: {
      "zh-CN": "修改站点信息，执行备份与迁移。",
      en: "Update site settings, back up, or migrate your gallery.",
    },
  },
  {
    slug: "account",
    icon: ShieldCheck,
    title: { "zh-CN": "账户设置", en: "Account" },
    description: {
      "zh-CN": "管理密码、Passkey 和登录会话。",
      en: "Manage passwords, passkeys, and active sessions.",
    },
  },
];

const copy = {
  "zh-CN": {
    title: "PicImpact | 开源、自托管的照片图库",
    subtitle: "开源、自托管的照片图库",
    description: "在自己的域名下发布照片和相册，自己决定照片存在哪里、向谁公开。",
    deploy: "开始部署",
    docs: "阅读文档",
    deployment: "部署 PicImpact",
    deploymentOverview: "部署前准备",
    features: "功能模块",
    modules: "功能模块总览",
    gallery: "了解公开图库",
    photo: "大苏尔海岸摄影",
  },
  en: {
    title: "PicImpact | An open-source, self-hosted photo gallery",
    subtitle: "An open-source, self-hosted photo gallery",
    description:
      "Publish photos and albums on your own domain. Choose where your photos are stored and which ones you share.",
    deploy: "Deploy PicImpact",
    docs: "Read the docs",
    deployment: "Deploy PicImpact",
    deploymentOverview: "Deployment prerequisites",
    features: "Features",
    modules: "All feature guides",
    gallery: "Explore the public gallery",
    photo: "Big Sur coastline photography",
  },
};

export function loader({ params, request }: Route.LoaderArgs) {
  const lang = params.lang ?? i18n.defaultLanguage;
  if (!isDocsLocale(lang)) throw new Response("Not found", { status: 404 });
  if (params.lang === i18n.defaultLanguage) {
    return redirect(getHomeUrl(lang) + new URL(request.url).search, 308);
  }

  return { lang };
}

export default function Home({ loaderData: { lang } }: Route.ComponentProps) {
  const text = copy[lang];
  const docsUrl = getDocsUrl([], lang);

  return (
    <HomeLayout
      {...baseOptions(lang)}
      links={[
        { text: lang === "zh-CN" ? "文档" : "Docs", url: docsUrl, active: "nested-url" },
        { text: text.features, url: getDocsUrl(["modules"], lang) },
      ]}
    >
      <title>{text.title}</title>
      <meta name="description" content={text.description} />
      <div id="nd-page">
        <section className="picimpact-hero" aria-labelledby="picimpact-title">
          <img
            className="picimpact-hero-image"
            src="/big-sur-coastline.webp"
            width={1800}
            height={1200}
            alt=""
            fetchPriority="high"
          />
          <div className="picimpact-shell relative py-20 sm:py-24">
            <h1
              id="picimpact-title"
              className="text-5xl leading-none font-bold sm:text-7xl lg:text-8xl"
            >
              {appName}
            </h1>
            <p className="mt-5 max-w-xl text-xl leading-snug font-semibold sm:text-3xl">
              {text.subtitle}
            </p>
            <p className="mt-3 max-w-lg text-base leading-relaxed text-white/90 sm:text-lg">
              {text.description}
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <a
                className="picimpact-cta bg-emerald-200 text-emerald-950 hover:bg-emerald-100"
                href="#deploy"
              >
                {text.deploy}
                <ArrowDown className="size-4" aria-hidden="true" />
              </a>
              <Link
                className="picimpact-cta border border-white/60 bg-black/25 text-white hover:bg-black/45"
                to={docsUrl}
              >
                <BookOpen className="size-4" aria-hidden="true" />
                {text.docs}
              </Link>
            </div>
          </div>
        </section>

        <section
          id="deploy"
          className="picimpact-shell scroll-mt-20 py-10 sm:py-12"
          aria-labelledby="deployment-title"
        >
          <div className="mb-5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
            <h2 id="deployment-title" className="text-2xl font-semibold sm:text-3xl">
              {text.deployment}
            </h2>
            <Link to={getDocsUrl(["deployment"], lang)} className="picimpact-text-link">
              {text.deploymentOverview} <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>
          <ul className="grid gap-3 md:grid-cols-3">
            {deploymentGuides.map(({ slug, title, description, color, icon: Icon }) => (
              <li key={slug}>
                <Link
                  className="picimpact-guide rounded-lg border border-fd-border p-5"
                  to={getDocsUrl([slug], lang)}
                >
                  <Icon className={`mb-4 size-5 ${color}`} aria-hidden="true" />
                  <h3 className="flex items-start justify-between gap-2 font-semibold">
                    {title[lang]}{" "}
                    <ArrowUpRight
                      className="mt-0.5 size-4 shrink-0 text-fd-muted-foreground"
                      aria-hidden="true"
                    />
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-fd-muted-foreground">
                    {description[lang]}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section
          className="border-y border-fd-border bg-fd-muted/40"
          aria-labelledby="features-title"
        >
          <div className="picimpact-shell py-10 sm:py-12">
            <div className="mb-5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
              <h2 id="features-title" className="text-2xl font-semibold sm:text-3xl">
                {text.features}
              </h2>
              <Link to={getDocsUrl(["modules"], lang)} className="picimpact-text-link">
                {text.modules} <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>
            <ul className="grid gap-x-6 sm:grid-cols-2 lg:grid-cols-4">
              {featureGuides.map(({ slug, title, description, icon: Icon }) => (
                <li key={slug} className="border-t border-fd-border">
                  <Link
                    className="picimpact-guide rounded-sm px-2 py-4"
                    to={getDocsUrl([slug], lang)}
                  >
                    <h3 className="flex items-center gap-2 text-sm font-semibold">
                      <Icon
                        className="size-4 shrink-0 text-fd-muted-foreground"
                        aria-hidden="true"
                      />
                      {title[lang]}
                    </h3>
                    <p className="mt-1.5 ps-6 text-sm leading-relaxed text-fd-muted-foreground">
                      {description[lang]}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
            <Link to={getDocsUrl(["gallery"], lang)} className="picimpact-text-link mt-5">
              {text.gallery} <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>
        </section>
      </div>

      <footer className="picimpact-shell flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-6 text-sm text-fd-muted-foreground">
        <a href={repositoryUrl} className="picimpact-text-link">
          GitHub
        </a>
        <span>
          {text.photo}:{" "}
          <a
            className="underline-offset-4 hover:underline"
            href="https://unsplash.com/photos/aerial-view-of-cliffs-and-ocean-JSv9uK-9ZUg"
          >
            Thomas Marban / Unsplash
          </a>
        </span>
      </footer>
    </HomeLayout>
  );
}
