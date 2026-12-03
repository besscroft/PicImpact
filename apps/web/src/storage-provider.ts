export const STORAGE_PROVIDERS = [
  { value: "s3", label: "S3 API" },
  { value: "r2", label: "Cloudflare R2" },
] as const;

export type StorageProvider = (typeof STORAGE_PROVIDERS)[number]["value"];

export function isStorageProvider(value: unknown): value is StorageProvider {
  return value === "s3" || value === "r2";
}

export function isNamedStorage(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
}

export function isStorageId(value: unknown): value is string {
  return isStorageProvider(value) || isNamedStorage(value);
}

export type StorageProfile = {
  id: string;
  provider: StorageProvider;
  name: string;
  enabled: boolean;
  ready: boolean;
  binding: boolean;
  values: Record<string, string>;
};

export type UploadStorage = Pick<StorageProfile, "id" | "provider" | "name"> & { managed: boolean };
