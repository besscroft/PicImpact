import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useLocation,
} from "react-router";
import { RootProvider } from "fumadocs-ui/provider/react-router";
import { i18nProvider } from "fumadocs-ui/i18n";
import type { Route } from "./+types/root";
import "./app.css";
import NotFound from "./routes/not-found";
import { isMarkdownPreferred } from "fumadocs-core/negotiation";
import { docsLlms } from "@/lib/source";
import { i18n, isDocsLocale, translations } from "@/lib/i18n";

export const links: Route.LinksFunction = () => [
  { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
];

function useDocsLocale() {
  const { pathname } = useLocation();
  const prefix = pathname.split("/")[1];
  return isDocsLocale(prefix) ? prefix : i18n.defaultLanguage;
}

export function Layout({ children }: { children: React.ReactNode }) {
  const lang = useDocsLocale();

  return (
    <html lang={lang} suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <Meta />
        <Links />
      </head>
      <body className="flex flex-col min-h-screen">
        <RootProvider i18n={i18nProvider(translations, lang)}>{children}</RootProvider>
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const lang = useDocsLocale();
  const isChinese = lang === "zh-CN";
  const message = isChinese ? "无法加载页面" : "Unable to load the page";
  let details = isChinese ? "发生了意外错误。" : "An unexpected error occurred.";
  let stack: string | undefined;

  if (isRouteErrorResponse(error)) {
    if (error.status === 404) return <NotFound lang={lang} />;
  } else if (import.meta.env.DEV && error && error instanceof Error) {
    details = error.message;
    stack = error.stack;
  }

  return (
    <main className="pt-16 p-4 w-full max-w-[1400px] mx-auto">
      <h1>{message}</h1>
      <p>{details}</p>
      {stack && (
        <pre className="w-full p-4 overflow-x-auto">
          <code>{stack}</code>
        </pre>
      )}
    </main>
  );
}

/** serve the files of `docsLlms` at their paths, and docs pages as Markdown to clients that prefer it */
const llmsMiddleware: Route.MiddlewareFunction = async ({ request }) => {
  const { pathname } = new URL(request.url);
  const file = await docsLlms.serve(pathname);
  if (file) return file;

  const markdown = isMarkdownPreferred(request) && (await docsLlms.serve(`${pathname}.md`));
  if (markdown) {
    // this URL has two representations, selected by `Accept`
    markdown.headers.set("Vary", "Accept");
    return markdown;
  }
};

export const middleware = [llmsMiddleware];
