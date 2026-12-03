import { libraryPath } from "./library";

const reservedSegments = new Set(["admin", "api", "assets", libraryPath.slice(1), "map", "p", "preview", "tags"]);
const reservedFiles = new Set(["/favicon.ico", "/favicon.svg", "/index.html"]);

export function isReservedAlbumRoute(path: string): boolean {
  const pathname = new URL(`https://picimpact.invalid/${path.trim().replace(/^[/\\]+/, "")}`).pathname;
  const normalized = decodePath(pathname).replace(/\/{2,}/g, "/");
  return (
    normalized === "/" ||
    reservedSegments.has(normalized.split("/")[1]) ||
    reservedFiles.has(normalized.replace(/\/$/, "")) ||
    normalized.includes("/preview/")
  );
}

function decodePath(pathname: string): string {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}
