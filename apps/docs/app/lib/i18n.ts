import { defineI18n } from "fumadocs-core/i18n";
import { uiTranslations } from "fumadocs-ui/i18n";

export const i18n = defineI18n({
  languages: ["zh-CN", "en"],
  defaultLanguage: "zh-CN",
  hideLocale: "default-locale",
  parser: "dir",
  fallbackLanguage: null,
});

export function isDocsLocale(value: string): value is (typeof i18n.languages)[number] {
  return i18n.languages.some((locale) => locale === value);
}

export const translations = i18n
  .translations()
  .extend(uiTranslations())
  .add({
    en: { displayName: "English" },
    "zh-CN": {
      displayName: "简体中文",
      "Back to Home(404 not found page)": "返回首页",
      "Choose a language(language switcher)": "切换语言",
      "Close Search(search dialog)(aria-label)": "关闭搜索",
      "Close Sidebar(sidebar)(aria-label)": "关闭侧边栏",
      "Collapse Sidebar(sidebar)(aria-label)": "收起侧边栏",
      "Copied Anchor Link(heading anchor)(aria-label)": "已复制标题链接",
      "Copied Markdown(page actions)": "已复制 Markdown",
      "Copied Text(code block)(aria-label)": "已复制文本",
      "Copy Anchor Link(heading anchor)(aria-label)": "复制标题链接",
      "Copy Markdown(page actions)": "复制 Markdown",
      "Copy Text(code block)(aria-label)": "复制文本",
      "Dark(theme switcher)(aria-label)": "深色",
      "Language(language switcher)": "语言",
      "Light(theme switcher)(aria-label)": "浅色",
      "Next Page(pagination)": "下一页",
      "No Headings(table of contents)": "暂无标题",
      "No results found(search dialog)": "未找到结果",
      "On this page(table of contents)": "本页目录",
      "Open Search(search trigger)(aria-label)": "打开搜索",
      "Open Sidebar(sidebar)(aria-label)": "打开侧边栏",
      "Open(page actions)": "打开",
      "Page Not Found(404 not found page)": "找不到页面",
      "Previous Page(pagination)": "上一页",
      "Read {url}, I want to ask questions about it.(page actions)":
        "阅读 {url}，我想了解其中的内容。",
      "Search failed(search dialog)": "搜索失败",
      "Search failed, showing results for {query}(search dialog)":
        "搜索失败，正在显示「{query}」的结果",
      "Search(search dialog)": "搜索文档",
      "Search(search trigger)": "搜索文档",
      "Skip to Content(skip link)": "跳到正文",
      "System(theme switcher)(aria-label)": "跟随系统",
      "Table of Contents(inline table of contents)": "目录",
      "The page you are looking for might have been removed, had its name changed, or is temporarily unavailable.(404 not found page)":
        "你访问的页面可能已删除、改名或暂时无法访问。",
      "Theme(site menu)": "主题",
      "Toggle Menu(home layout header)(aria-label)": "打开或关闭导航菜单",
      "Toggle Theme(theme switcher)(aria-label)": "切换主题",
      "View as Markdown(page actions)": "查看 Markdown",
    },
  });
