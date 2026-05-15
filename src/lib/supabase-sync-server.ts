import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const storageDir = process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, "MediaHoard-EX")
  : path.join(os.homedir(), ".mediahoard-ex");
export const storageFile = path.join(storageDir, "app-storage.json");

export type StorageMap = Record<string, string>;

export type SupabaseConfig = {
  url: string;
  anonKey: string;
  table: string;
};

export type SupabaseSession = {
  accessToken: string;
  refreshToken?: string;
  userId: string;
  email?: string;
  expiresAt?: number;
};

export const SUPABASE_CONFIG_KEY = "mediahoard_supabase_config";
export const SUPABASE_SESSION_KEY = "mediahoard_supabase_session";
const DEFAULT_TABLE = "mediahoard_app_storage";

export const ensureStorageDir = async () => {
  await fs.mkdir(storageDir, { recursive: true });
};

export const readStorage = async (): Promise<StorageMap> => {
  await ensureStorageDir();
  try {
    const raw = await fs.readFile(storageFile, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === "object" && parsed !== null ? parsed as StorageMap : {};
  } catch {
    return {};
  }
};

export const writeStorage = async (data: StorageMap) => {
  await ensureStorageDir();
  await fs.writeFile(storageFile, JSON.stringify(data, null, 2), "utf8");
};

export const parseSupabaseConfig = (storage: StorageMap): SupabaseConfig | null => {
  const raw = storage[SUPABASE_CONFIG_KEY];
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SupabaseConfig>;
    if (!parsed.url || !parsed.anonKey) return null;
    return {
      url: parsed.url.replace(/\/+$/, ""),
      anonKey: parsed.anonKey,
      table: parsed.table || DEFAULT_TABLE,
    };
  } catch {
    return null;
  }
};

export const parseSupabaseSession = (storage: StorageMap): SupabaseSession | null => {
  const raw = storage[SUPABASE_SESSION_KEY];
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SupabaseSession>;
    if (!parsed.accessToken || !parsed.userId) return null;
    return {
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken,
      userId: parsed.userId,
      email: parsed.email,
      expiresAt: parsed.expiresAt,
    };
  } catch {
    return null;
  }
};

export const isSyncKey = (key: string) =>
  key !== SUPABASE_CONFIG_KEY
  && key !== SUPABASE_SESSION_KEY
  && !key.startsWith("mediahoard_supabase_");

const supabaseHeaders = (config: SupabaseConfig, session?: SupabaseSession | null) => ({
  apikey: config.anonKey,
  authorization: `Bearer ${session?.accessToken || config.anonKey}`,
  "content-type": "application/json",
});

export const fetchRemoteStorageValue = async (
  config: SupabaseConfig,
  session: SupabaseSession,
  key: string,
) => {
  const url = new URL(`${config.url}/rest/v1/${config.table}`);
  url.searchParams.set("user_id", `eq.${session.userId}`);
  url.searchParams.set("key", `eq.${key}`);
  url.searchParams.set("select", "value");
  url.searchParams.set("limit", "1");

  const response = await fetch(url, {
    headers: supabaseHeaders(config, session),
    cache: "no-store",
  });
  if (!response.ok) return null;
  const rows = await response.json().catch(() => []) as Array<{ value?: string }>;
  return typeof rows[0]?.value === "string" ? rows[0].value : null;
};

export const upsertRemoteStorageValue = async (
  config: SupabaseConfig,
  session: SupabaseSession,
  key: string,
  value: string,
) => {
  if (!isSyncKey(key)) return;
  const response = await fetch(`${config.url}/rest/v1/${config.table}`, {
    method: "POST",
    headers: {
      ...supabaseHeaders(config, session),
      prefer: "resolution=merge-duplicates",
    },
    body: JSON.stringify({
      user_id: session.userId,
      key,
      value,
      updated_at: new Date().toISOString(),
    }),
  });
  if (!response.ok) {
    const message = await response.text().catch(() => "");
    throw new Error(message || "Failed to sync app storage to Supabase.");
  }
};

export const deleteRemoteStorageValue = async (
  config: SupabaseConfig,
  session: SupabaseSession,
  key: string,
) => {
  if (!isSyncKey(key)) return;
  const url = new URL(`${config.url}/rest/v1/${config.table}`);
  url.searchParams.set("user_id", `eq.${session.userId}`);
  url.searchParams.set("key", `eq.${key}`);
  await fetch(url, {
    method: "DELETE",
    headers: supabaseHeaders(config, session),
  }).catch(() => undefined);
};

export const fetchAllRemoteStorage = async (config: SupabaseConfig, session: SupabaseSession) => {
  const url = new URL(`${config.url}/rest/v1/${config.table}`);
  url.searchParams.set("user_id", `eq.${session.userId}`);
  url.searchParams.set("select", "key,value,updated_at");
  url.searchParams.set("order", "updated_at.desc");
  const response = await fetch(url, {
    headers: supabaseHeaders(config, session),
    cache: "no-store",
  });
  if (!response.ok) {
    const message = await response.text().catch(() => "");
    throw new Error(message || "Failed to load Supabase storage.");
  }
  return response.json() as Promise<Array<{ key: string; value: string; updated_at?: string }>>;
};

export const createAuthSession = (payload: {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  user?: { id?: string; email?: string };
}): SupabaseSession => {
  if (!payload.access_token || !payload.user?.id) {
    throw new Error("Supabase did not return an authenticated session.");
  }
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token,
    userId: payload.user.id,
    email: payload.user.email,
    expiresAt: payload.expires_in ? Date.now() + payload.expires_in * 1000 : undefined,
  };
};

