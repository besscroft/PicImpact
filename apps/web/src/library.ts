import type { Photo } from "./types";

export const libraryDimensions = ["year", "camera", "lens", "album", "tag"] as const;
export type LibraryDimension = (typeof libraryDimensions)[number];
export type LibraryFilter = { dimension: LibraryDimension; value: string };

export type LibraryCover = Pick<Photo, "id" | "preview_url" | "blurhash">;
export type LibraryGroup = { value: string; label: string; count: number; covers: LibraryCover[] };
export type LibraryOverview = Record<LibraryDimension, LibraryGroup[]>;

export const libraryPath = "/lib";

export function isLibraryDimension(value?: string | null): value is LibraryDimension {
  return libraryDimensions.some((dimension) => dimension === value);
}

export function libraryHref(dimension: LibraryDimension, value: string) {
  const query = new URLSearchParams({ dimension, value });
  return `${libraryPath}?${query}`;
}
