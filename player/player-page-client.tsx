"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { command, destroy, getProperty, listenEvents, observeProperties, setProperty, setVideoMarginRatio } from "tauri-plugin-libmpv-api";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { useRouter } from "next/navigation";
import type { Stream } from "@/hooks/use-details";
import { fetchStremioSubtitles, useDetails } from "@/hooks/use-details";
import { useAddons } from "@/hooks/use-addons";
import { usePlaybackPreferences } from "@/hooks/use-playback-preferences";
import { getAppStorageItem, setAppStorageItem } from "@/lib/app-storage";
import { getLanguageLabel, buildSourceOption, type SourceOption, type SubtitleOption } from "@/lib/media-source";
import { isDesktopShell } from "@/lib/desktop-player";
import { normalizePlayerPayload } from "@player/query";
import { playerOpenEvent } from "@player/window";
import type { NativeSubtitleSettings, NativeTrackOption, PlayerLaunchPayload, PlayerProgressPayload, PlayerQuery } from "@player/types";
import { PlayerShell, goblinPlayerRangeStyles, type GoblinPlayerController } from "@player/goblin-player-ui";
import goblinIcon from "@player/goblinicon.webp";

const subtitleSettingsStorageKey = "mediahoard_native_player_subtitle_settings";

const defaultSubtitleSettings: NativeSubtitleSettings = {
    font: "Arial",
    size: 52,
    color: "#ffffff",
    backgroundColor: "#000000",
    backgroundOpacity: 65,
    delay: 0,
};

const chromeIdleDelayMs = 2400;

const savePlaybackProgress = async (
    progress: PlayerProgressPayload,
    time: number,
    duration: number,
    reason: string,
) => {
    const safeTime = Number.isFinite(time) ? Math.max(0, time) : 0;
    const safeDuration = Number.isFinite(duration) ? Math.max(0, duration) : 0;
    if (!progress.storageKey || !progress.itemKey) return;

    const raw = await getAppStorageItem(progress.storageKey);
    let parsed: Record<string, unknown> = {};
    if (raw) {
        try {
            parsed = JSON.parse(raw) as Record<string, unknown>;
        } catch {
            parsed = {};
        }
    }
    const next = { ...parsed };

    const isComplete = safeDuration > 0 && safeTime / safeDuration >= 0.92;
    if (isComplete && progress.nextItemKey && progress.nextEpisodeId) {
        next[progress.nextItemKey] = {
            ...progress,
            itemKey: progress.nextItemKey,
            episodeId: progress.nextEpisodeId,
            episodeTitle: progress.nextEpisodeTitle || null,
            season: progress.nextSeason || null,
            episode: progress.nextEpisode || null,
            playbackUrl: null,
            requestHeaders: null,
            subtitles: [],
            behaviorHints: null,
            time: 20,
            duration: 0,
            updatedAt: Date.now(),
            reason: "next-episode",
        };
        delete next[progress.itemKey];
    } else if (safeTime < 20 || isComplete) {
        delete next[progress.itemKey];
    } else {
        next[progress.itemKey] = {
            ...progress,
            time: safeTime,
            duration: safeDuration,
            updatedAt: Date.now(),
            reason,
        };
    }

    await setAppStorageItem(progress.storageKey, JSON.stringify(next));
};

type PlayerPageClientProps = {
    initialQuery: PlayerQuery;
};

type MpvTrackLike = {
    id?: number;
    type?: string;
    selected?: boolean;
    external?: boolean;
    lang?: string;
    title?: string;
};

type LibmpvRuntimeDiagnostics = {
    checks: Array<{
        path: string;
        exists: boolean;
        loadable: boolean;
        error: string | null;
    }>;
    pathEntries: string[];
};

type NativePlayerDebugSnapshot = {
    pause: unknown;
    timePos: unknown;
    duration: unknown;
    aid: unknown;
    sid: unknown;
    vid: unknown;
    trackList: unknown;
    mediaTitle: unknown;
};

type MpvNodeLike = {
    data?: unknown;
    value?: unknown;
    values?: unknown;
    items?: unknown;
};

type MpvMapEntryLike = {
    key?: unknown;
    name?: unknown;
    value?: unknown;
    data?: unknown;
};

const observedPlaybackProperties = [
    ["pause", "flag"],
    ["time-pos", "double", "none"],
    ["duration", "double", "none"],
    ["volume", "double", "none"],
    ["mute", "flag", "none"],
    ["media-title", "string", "none"],
    ["aid", "int64", "none"],
    ["sid", "int64", "none"],
    ["track-list", "node", "none"],
    ["playlist-count", "int64", "none"],
    ["playlist-pos-1", "int64", "none"],
    ["demuxer-cache-duration", "double", "none"],
] as const;

const unwrapMpvNodeValue = (value: unknown): unknown => {
    if (Array.isArray(value)) {
        return value;
    }

    if (value && typeof value === "object") {
        const candidate = value as MpvNodeLike;
        if (Array.isArray(candidate.data)) {
            return candidate.data;
        }
        if (Array.isArray(candidate.value)) {
            return candidate.value;
        }
        if (Array.isArray(candidate.values)) {
            return candidate.values;
        }
        if (Array.isArray(candidate.items)) {
            return candidate.items;
        }
        if (candidate.data && typeof candidate.data === "object") {
            return unwrapMpvNodeValue(candidate.data);
        }
        if (candidate.value && typeof candidate.value === "object") {
            return unwrapMpvNodeValue(candidate.value);
        }
    }

    return value;
};

const unwrapMpvScalarValue = (value: unknown): unknown => {
    if (value && typeof value === "object") {
        const candidate = value as MpvNodeLike;
        if (candidate.data !== undefined && !Array.isArray(candidate.data)) {
            return unwrapMpvScalarValue(candidate.data);
        }
        if (candidate.value !== undefined && !Array.isArray(candidate.value)) {
            return unwrapMpvScalarValue(candidate.value);
        }
    }

    return value;
};

const takeTrackArray = (value: unknown) => {
    const normalized = unwrapMpvNodeValue(value);
    return Array.isArray(normalized) ? normalized as MpvTrackLike[] : [];
};

const readNumericProperty = (value: unknown) => {
    const normalized = unwrapMpvScalarValue(value);
    if (typeof normalized === "number" && Number.isFinite(normalized)) {
        return normalized;
    }

    if (typeof normalized === "string") {
        const parsed = Number(normalized);
        if (Number.isFinite(parsed)) {
            return parsed;
        }
    }

    return null;
};

const readBooleanProperty = (value: unknown) => {
    const normalized = unwrapMpvScalarValue(value);
    return typeof normalized === "boolean" ? normalized : null;
};

const readStringProperty = (value: unknown) => {
    const normalized = unwrapMpvScalarValue(value);
    return typeof normalized === "string" ? normalized : null;
};

const getMpvProperty = async (windowLabel: string, name: string, formats: Array<"string" | "flag" | "int64" | "double" | "node">) => {
    for (const format of formats) {
        const value = await getProperty<unknown>(name, format, windowLabel).catch(() => undefined);
        if (value !== undefined && value !== null) {
            return value;
        }
    }

    return null;
};

const readMpvObjectField = (value: unknown, key: string): unknown => {
    if (!value || typeof value !== "object") {
        return undefined;
    }

    const direct = value as Record<string, unknown>;
    if (direct[key] !== undefined) {
        return direct[key];
    }

    for (const containerKey of ["data", "value", "values", "items"] as const) {
        const container = direct[containerKey];
        if (Array.isArray(container)) {
            for (const entry of container as MpvMapEntryLike[]) {
                const entryKey = readStringProperty(entry.key ?? entry.name);
                if (entryKey === key) {
                    return entry.value ?? entry.data;
                }
            }
        }
        if (container && typeof container === "object") {
            const nested = readMpvObjectField(container, key);
            if (nested !== undefined) {
                return nested;
            }
        }
    }

    return undefined;
};

const getTorrentPlaybackUrl = (stream: Stream) => {
    if (!stream.infoHash) return null;
    const filePart = typeof stream.fileIdx === "number" ? `/${stream.fileIdx}` : "";
    return `http://127.0.0.1:11470/${stream.infoHash}${filePart}`;
};

const mergeSubtitleOptions = (...groups: SubtitleOption[][]) => {
    const seen = new Set<string>();

    return groups
        .flat()
        .filter((subtitle) => {
            const key = `${subtitle.lang}:${subtitle.url}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
};

const toSubtitleOptions = (subtitles: PlayerLaunchPayload["subtitles"] = []): SubtitleOption[] =>
    subtitles.map((subtitle, index) => ({
        id: subtitle.id || `payload-subtitle-${index}`,
        label: subtitle.label || `${getLanguageLabel(subtitle.lang)} Subtitle`,
        lang: subtitle.lang || "und",
        url: subtitle.url,
    }));

const formatUnknownError = (error: unknown, fallback: string) => {
    if (error instanceof Error && error.message) {
        return error.message;
    }

    if (typeof error === "string" && error.trim()) {
        return error;
    }

    if (error && typeof error === "object") {
        try {
            const serialized = JSON.stringify(error);
            if (serialized && serialized !== "{}") {
                return serialized;
            }
        } catch {}
    }

    return fallback;
};

const formatLibmpvDiagnostics = (diagnostics: LibmpvRuntimeDiagnostics) => {
    const failingCheck = diagnostics.checks.find((check) => !check.loadable);
    if (failingCheck) {
        const reason = failingCheck.error || (failingCheck.exists ? "Native library could not be loaded." : "Native library file is missing.");
        return `${reason} (${failingCheck.path})`;
    }

    const missingCheck = diagnostics.checks.find((check) => !check.exists);
    if (missingCheck) {
        return `Native library file is missing. (${missingCheck.path})`;
    }

    return null;
};

const formatTrackLabel = (track: { lang?: unknown; title?: unknown }, fallback: string) => {
    const title = readStringProperty(track.title);
    const lang = readStringProperty(track.lang);
    const parts = [
        title,
        lang ? getLanguageLabel(lang) : undefined,
    ].filter(Boolean);

    return parts.join(" - ") || fallback;
};

const normalizeMpvTracks = (
    trackList: unknown,
    selectedAid: number | null,
    selectedSid: number | null,
) => {
    const audioTracks: NativeTrackOption[] = [];
    const subtitleTracks: NativeTrackOption[] = [];

    for (const track of takeTrackArray(trackList)) {
        const rawTrackId = readMpvObjectField(track, "id");
        const rawTrackType = readMpvObjectField(track, "type");
        const rawTrackLang = readMpvObjectField(track, "lang");
        const rawTrackTitle = readMpvObjectField(track, "title");
        const rawTrackSelected = readMpvObjectField(track, "selected");
        const rawTrackExternal = readMpvObjectField(track, "external");
        const trackId = readNumericProperty(rawTrackId) ?? null;
        const trackType = readStringProperty(rawTrackType);
        const trackLang = readStringProperty(rawTrackLang) || undefined;
        const trackTitle = readStringProperty(rawTrackTitle) || undefined;
        const trackSelected = readBooleanProperty(rawTrackSelected) ?? Boolean(rawTrackSelected);
        const trackExternal = readBooleanProperty(rawTrackExternal) ?? Boolean(rawTrackExternal);

        if (trackType === "audio") {
            audioTracks.push({
                id: `audio-${trackId ?? crypto.randomUUID()}`,
                label: formatTrackLabel({ lang: rawTrackLang, title: rawTrackTitle }, `Audio ${trackId ?? audioTracks.length + 1}`),
                kind: "audio",
                mpvTrackId: trackId,
                selected: trackId === selectedAid || trackSelected,
                external: trackExternal,
                language: trackLang,
                title: trackTitle,
            });
        }

        if (trackType === "sub") {
            subtitleTracks.push({
                id: `subtitle-${trackId ?? crypto.randomUUID()}`,
                label: formatTrackLabel({ lang: rawTrackLang, title: rawTrackTitle }, `Subtitle ${trackId ?? subtitleTracks.length + 1}`),
                kind: "subtitle",
                mpvTrackId: trackId,
                selected: trackId === selectedSid || trackSelected,
                external: trackExternal,
                language: trackLang,
                title: trackTitle,
            });
        }
    }

    return { audioTracks, subtitleTracks };
};

const readIndexedMpvTracks = async (
    windowLabel: string,
    selectedAid: number | null,
    selectedSid: number | null,
) => {
    const trackCount = readNumericProperty(await getMpvProperty(windowLabel, "track-list/count", ["int64", "double", "string"]));

    if (trackCount === null || trackCount <= 0) {
        return { audioTracks: [], subtitleTracks: [] };
    }

    const audioTracks: NativeTrackOption[] = [];
    const subtitleTracks: NativeTrackOption[] = [];

    for (let index = 0; index < trackCount; index += 1) {
        const [rawId, rawType, rawLang, rawTitle, rawSelected, rawExternal] = await Promise.all([
            getMpvProperty(windowLabel, `track-list/${index}/id`, ["int64", "double", "string"]),
            getMpvProperty(windowLabel, `track-list/${index}/type`, ["string"]),
            getMpvProperty(windowLabel, `track-list/${index}/lang`, ["string"]),
            getMpvProperty(windowLabel, `track-list/${index}/title`, ["string"]),
            getMpvProperty(windowLabel, `track-list/${index}/selected`, ["flag", "string"]),
            getMpvProperty(windowLabel, `track-list/${index}/external`, ["flag", "string"]),
        ]);
        const trackId = readNumericProperty(rawId);
        const trackType = readStringProperty(rawType);
        const language = readStringProperty(rawLang) || undefined;
        const title = readStringProperty(rawTitle) || undefined;
        const selected = readBooleanProperty(rawSelected) ?? readStringProperty(rawSelected) === "yes";
        const external = readBooleanProperty(rawExternal) ?? readStringProperty(rawExternal) === "yes";

        if (trackType === "audio") {
            audioTracks.push({
                id: `audio-${trackId ?? index}`,
                label: formatTrackLabel({ lang: language, title }, `Audio ${trackId ?? audioTracks.length + 1}`),
                kind: "audio",
                mpvTrackId: trackId,
                selected: trackId === selectedAid || selected,
                external,
                language,
                title,
            });
        }

        if (trackType === "sub") {
            subtitleTracks.push({
                id: `subtitle-${trackId ?? index}`,
                label: formatTrackLabel({ lang: language, title }, `Subtitle ${trackId ?? subtitleTracks.length + 1}`),
                kind: "subtitle",
                mpvTrackId: trackId,
                selected: trackId === selectedSid || selected,
                external,
                language,
                title,
            });
        }
    }

    return { audioTracks, subtitleTracks };
};

const hexToMpvColor = (hex: string, alphaPercent = 100) => {
    const normalized = hex.replace("#", "");
    const value = normalized.length === 3
        ? normalized.split("").map((char) => char + char).join("")
        : normalized.padEnd(6, "0").slice(0, 6);
    const alpha = Math.max(0, Math.min(255, Math.round((alphaPercent / 100) * 255)));
    const alphaHex = alpha.toString(16).padStart(2, "0");

    return `#${alphaHex}${value}`;
};

const mpvLanguagePriority = (language?: string | null) => {
    switch ((language || "").trim().toLowerCase()) {
        case "english":
        case "en":
        case "eng":
            return "eng,en,en-us,en-gb,und";
        case "spanish":
        case "es":
        case "spa":
        case "español":
            return "spa,es,es-es,es-mx,und";
        case "french":
        case "fr":
        case "fre":
        case "fra":
            return "fre,fra,fr,fr-fr,und";
        case "german":
        case "de":
        case "ger":
        case "deu":
            return "ger,deu,de,de-de,und";
        case "japanese":
        case "ja":
        case "jpn":
            return "jpn,ja,ja-jp,und";
        default:
            return null;
    }
};

const withTimeout = async <T,>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> => {
    let timeout: ReturnType<typeof setTimeout> | null = null;

    try {
        return await Promise.race([
            promise,
            new Promise<never>((_, reject) => {
                timeout = setTimeout(() => reject(new Error(message)), timeoutMs);
            }),
        ]);
    } finally {
        if (timeout) {
            clearTimeout(timeout);
        }
    }
};

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const isNativeMediaReady = (snapshot: NativePlayerDebugSnapshot | null) => {
    if (!snapshot) return false;

    const duration = readNumericProperty(snapshot.duration);
    const timePos = readNumericProperty(snapshot.timePos);
    const trackList = takeTrackArray(snapshot.trackList);
    const vid = readNumericProperty(snapshot.vid);
    const aid = readNumericProperty(snapshot.aid);

    return Boolean(
        (duration !== null && duration > 0)
        || timePos !== null
        || trackList.length > 0
        || vid !== null
        || aid !== null
    );
};

const waitForNativeMediaSnapshot = async (
    windowLabel: string,
    isCurrentRun: () => boolean,
    timeoutMs = 20000,
) => {
    const started = Date.now();
    let lastSnapshot: NativePlayerDebugSnapshot | null = null;

    while (isCurrentRun() && Date.now() - started < timeoutMs) {
        lastSnapshot = await invoke<NativePlayerDebugSnapshot>("get_native_player_debug_snapshot", {
            windowLabel,
        }).catch(() => null);

        if (isNativeMediaReady(lastSnapshot)) {
            return lastSnapshot;
        }

        await delay(300);
    }

    if (!isCurrentRun()) {
        return lastSnapshot;
    }

    return lastSnapshot;
};

const debugPlayerEvent = (message: string, data?: Record<string, unknown>) => {
    if (typeof window === "undefined") {
        return;
    }

    const params = new URLSearchParams({
        scope: "player-debug",
        message,
    });

    if (data) {
        params.set("data", JSON.stringify(data));
    }

    void fetch(`/api/debug-log?${params.toString()}`, {
        method: "GET",
        cache: "no-store",
    }).catch(() => undefined);
};

export default function PlayerPageClient({ initialQuery }: PlayerPageClientProps) {
    const router = useRouter();
    const { preferences } = usePlaybackPreferences();
    const { installedAddons, isLoaded: addonsLoaded } = useAddons();
    const [desktopShell, setDesktopShell] = useState(false);
    const [desktopEnvironmentResolved, setDesktopEnvironmentResolved] = useState(false);
    const [currentPlayerWindowLabel, setCurrentPlayerWindowLabel] = useState<string | null>(null);
    const hasActiveMpvSessionRef = useRef(false);
    const mpvInitRunIdRef = useRef(0);
    const initializedPlaybackKeyRef = useRef<string | null>(null);
    const syncedSubtitleKeyRef = useRef<string | null>(null);
    const playbackClockRef = useRef({ sampledAt: 0, timePos: 0 });
    const lastProgressSaveRef = useRef({ savedAt: 0, time: 0 });
    const latestProgressSnapshotRef = useRef<{
        progress: PlayerProgressPayload | null;
        timePos: number;
        duration: number;
    }>({ progress: null, timePos: 0, duration: 0 });
    const [launchState, setLaunchState] = useState<PlayerQuery>(initialQuery);
    const [selectedSourceId, setSelectedSourceId] = useState<string | null>(
        typeof initialQuery.sourceIndex === "number"
            ? `stream-${initialQuery.sourceIndex}`
            : initialQuery.playbackUrl
                ? "launch-source"
                : null
    );
    const [openPanel, setOpenPanel] = useState<"sources" | "audio" | "subtitles" | "style" | null>(null);
    const [selectedAudioTrackId, setSelectedAudioTrackId] = useState<string>("auto");
    const [selectedSubtitleTrackId, setSelectedSubtitleTrackId] = useState<string>("off");
    const [audioTracks, setAudioTracks] = useState<NativeTrackOption[]>([]);
    const [subtitleTracks, setSubtitleTracks] = useState<NativeTrackOption[]>([]);
    const [playbackState, setPlaybackState] = useState({
        pause: false,
        timePos: 0,
        duration: 0,
        volume: 100,
        mute: false,
        mediaTitle: "",
        playlistCount: 0,
        playlistPosition: 0,
        cacheDuration: null as number | null,
    });
    const [playbackBackend, setPlaybackBackend] = useState<"native" | null>(null);
    const [playerReady, setPlayerReady] = useState(false);
    const [nativeMediaReady, setNativeMediaReady] = useState(false);
    const [playerLoading, setPlayerLoading] = useState(false);
    const [playerError, setPlayerError] = useState<string | null>(null);
    const [playerMessage, setPlayerMessage] = useState<string | null>(null);
    const [controlsVisible, setControlsVisible] = useState(true);
    const [fullscreen, setFullscreen] = useState(false);
    const [addonSubtitles, setAddonSubtitles] = useState<SubtitleOption[]>([]);
    const [subtitleSettings, setSubtitleSettings] = useState<NativeSubtitleSettings>(() => {
        if (typeof window === "undefined") {
            return defaultSubtitleSettings;
        }

        try {
            const stored = window.localStorage.getItem(subtitleSettingsStorageKey);
            return stored ? { ...defaultSubtitleSettings, ...JSON.parse(stored) } : defaultSubtitleSettings;
        } catch {
            return defaultSubtitleSettings;
        }
    });
    const {
        meta,
        metaLoading,
        streams,
        streamsLoading,
        activeEpisodeId,
        setActiveEpisodeId,
        isFullyLoaded,
    } = useDetails(launchState.type, launchState.id, {
        skipStreams: !launchState.type || !launchState.id,
        skipMeta: false,
    });

    const payloadSource = useMemo<SourceOption | null>(() => {
        if (!launchState.playbackUrl) {
            return null;
        }

        const subtitles = toSubtitleOptions(launchState.subtitles);
        const playbackUrl = launchState.playbackUrl || undefined;
        const kind = launchState.sourceKind === "local"
            ? "local"
            : launchState.sourceKind === "torrent"
                    ? "torrent"
                    : launchState.sourceKind === "youtube"
                        ? "youtube"
                        : launchState.sourceKind === "hls"
                            ? "hls"
                            : launchState.sourceKind === "dash"
                                ? "dash"
                                : playbackUrl
                                    ? "direct"
                                : "direct";

        return {
            id: "launch-source",
            kind,
            label: launchState.sourceLabel || "Selected Source",
            description: launchState.sourceDescription || launchState.title || launchState.playbackUrl || "Selected source",
            badges: ["Launch"],
            url: playbackUrl,
            requestHeaders: launchState.requestHeaders || undefined,
            ytId: kind === "youtube" && playbackUrl ? playbackUrl : undefined,
            subtitles,
            isLikelyPlayable: Boolean(playbackUrl),
            isNativePreferred: true,
        };
    }, [launchState]);

    useEffect(() => {
        const frame = window.requestAnimationFrame(() => {
            const nextDesktopShell = isDesktopShell();
            setDesktopShell(nextDesktopShell);
            setCurrentPlayerWindowLabel(nextDesktopShell ? null : "player");
            setDesktopEnvironmentResolved(true);
            debugPlayerEvent("desktop-environment-resolved", {
                nextDesktopShell,
                initialPlaybackUrl: initialQuery.playbackUrl,
            });
        });

        return () => {
            window.cancelAnimationFrame(frame);
        };
    }, [initialQuery.playbackUrl]);

    useEffect(() => {
        if (!desktopEnvironmentResolved || !desktopShell) return;

        if (!desktopShell) return;

        const frame = window.requestAnimationFrame(() => {
            try {
                const label = getCurrentWebviewWindow().label;
                setCurrentPlayerWindowLabel(label);
                debugPlayerEvent("window-label-resolved", { label });
            } catch (error) {
                console.error("[native-player] failed to resolve current window label", error);
                setPlayerError("Goblin Player could not attach to the desktop window.");
                setPlayerLoading(false);
                debugPlayerEvent("window-label-error", {
                    error: formatUnknownError(error, "unknown-window-label-error"),
                });
            }
        });

        return () => {
            window.cancelAnimationFrame(frame);
        };
    }, [desktopEnvironmentResolved, desktopShell]);

    useEffect(() => {
        if (!launchState.episodeId || launchState.episodeId === activeEpisodeId) return;
        setActiveEpisodeId(launchState.episodeId);
    }, [activeEpisodeId, launchState.episodeId, setActiveEpisodeId]);

    useEffect(() => {
        if (!desktopShell || !currentPlayerWindowLabel) return;

        document.documentElement.dataset.playerSurface = "goblin";
        document.body.dataset.playerSurface = "goblin";
        void getCurrentWebviewWindow().setBackgroundColor({
            red: 0,
            green: 0,
            blue: 0,
            alpha: 0,
        }).catch(() => undefined);
        void getCurrentWebview().setBackgroundColor(null).catch(() => undefined);

        return () => {
            delete document.documentElement.dataset.playerSurface;
            delete document.body.dataset.playerSurface;
        };
    }, [currentPlayerWindowLabel, desktopShell]);

    useEffect(() => {
        if (!desktopShell || !currentPlayerWindowLabel) return;

        const currentWindow = getCurrentWebviewWindow();
        let disposed = false;
        let unlisten: (() => void) | null = null;

        void currentWindow.listen<PlayerLaunchPayload>(playerOpenEvent, (event) => {
            if (disposed) return;
            const nextLaunchState = normalizePlayerPayload(event.payload);
            setSelectedSourceId(
                typeof nextLaunchState.sourceIndex === "number"
                    ? `stream-${nextLaunchState.sourceIndex}`
                    : nextLaunchState.playbackUrl
                        ? "launch-source"
                        : null,
            );
            setOpenPanel(null);
            setSelectedAudioTrackId("auto");
            setSelectedSubtitleTrackId("off");
            setLaunchState(nextLaunchState);
        }).then((cleanup) => {
            unlisten = cleanup;
        }).catch(() => undefined);

        return () => {
            disposed = true;
            unlisten?.();
        };
    }, [currentPlayerWindowLabel, desktopShell]);

    useEffect(() => {
        if (!desktopShell || !currentPlayerWindowLabel) return;

        return () => {
            void destroy(currentPlayerWindowLabel).catch(() => undefined);
            void invoke("clear_active_player_window_label", {
                windowLabel: currentPlayerWindowLabel,
            }).catch(() => undefined);
        };
    }, [currentPlayerWindowLabel, desktopShell]);

    useEffect(() => {
        if (typeof window === "undefined") return;
        window.localStorage.setItem(subtitleSettingsStorageKey, JSON.stringify(subtitleSettings));
    }, [subtitleSettings]);

    useEffect(() => {
        if (!currentPlayerWindowLabel || !playerReady || playbackBackend !== "native") return;

        void setProperty("sub-ass-override", "force", currentPlayerWindowLabel).catch(() => undefined);
        void setProperty("sub-font", subtitleSettings.font, currentPlayerWindowLabel).catch(() => undefined);
        void setProperty("sub-font-size", subtitleSettings.size, currentPlayerWindowLabel).catch(() => undefined);
        void setProperty("sub-color", hexToMpvColor(subtitleSettings.color), currentPlayerWindowLabel).catch(() => undefined);
        void setProperty("sub-back-color", hexToMpvColor(subtitleSettings.backgroundColor, subtitleSettings.backgroundOpacity), currentPlayerWindowLabel).catch(() => undefined);
        void setProperty("sub-delay", subtitleSettings.delay, currentPlayerWindowLabel).catch(() => undefined);
    }, [currentPlayerWindowLabel, playerReady, playbackBackend, subtitleSettings]);

    const sourceOptions: SourceOption[] = useMemo(() => {
        const options = meta?.localOnly
            ? [{
                id: "local-file",
                kind: "local",
                label: "Local File",
                description: meta.localPath || meta.name,
                badges: ["Local"],
                subtitles: [],
                isLikelyPlayable: true,
                isNativePreferred: true,
            } satisfies SourceOption]
            : streams.map(buildSourceOption);

        if (!payloadSource) {
            return options;
        }

        if (options.length === 0) {
            return [payloadSource];
        }

        if (typeof launchState.sourceIndex === "number") {
            return options;
        }

        const hasMatchingOption = options.some((option) =>
            option.url === payloadSource.url
            && option.kind === payloadSource.kind
        );

        return hasMatchingOption ? options : [payloadSource, ...options];
    }, [launchState.sourceIndex, meta, payloadSource, streams]);

    const selectedSource = sourceOptions.find((option) => option.id === selectedSourceId)
        || payloadSource
        || sourceOptions.find((option) => option.isLikelyPlayable)
        || sourceOptions[0]
        || null;
    const nativePlaybackRequestActive = Boolean(
        launchState.playbackUrl
        || meta?.localPath
        || selectedSource?.url
        || selectedSource?.ytId
        || selectedSource?.stream,
    );
    const nextEpisode = useMemo(() => {
        if (meta?.type !== "series" || !meta.videos || !activeEpisodeId) return null;
        const currentIndex = meta.videos.findIndex((video) => video.id === activeEpisodeId);
        return currentIndex >= 0 ? meta.videos[currentIndex + 1] || null : null;
    }, [activeEpisodeId, meta]);
    useEffect(() => {
        let cancelled = false;

        if (!addonsLoaded || !meta || (!selectedSource?.stream && !launchState.behaviorHints)) {
            queueMicrotask(() => {
                if (!cancelled) {
                    setAddonSubtitles([]);
                }
            });
            return () => {
                cancelled = true;
            };
        }

        const subtitleLookupId = meta.type === "series"
            ? activeEpisodeId || launchState.episodeId || null
            : meta.imdb_id || launchState.id;
        if (!subtitleLookupId) {
            queueMicrotask(() => {
                if (!cancelled) {
                    setAddonSubtitles([]);
                }
            });
            return () => {
                cancelled = true;
            };
        }
        const stream = selectedSource.stream;
        const behaviorHints = stream?.behaviorHints || launchState.behaviorHints || null;

        void fetchStremioSubtitles(
            installedAddons,
            decodeURIComponent(launchState.type),
            subtitleLookupId,
            {
                videoId: meta.type === "series" ? subtitleLookupId : undefined,
                videoHash: behaviorHints?.videoHash || undefined,
                videoSize: behaviorHints?.videoSize || undefined,
            },
        )
            .then((subtitles) => {
                if (cancelled) return;
                setAddonSubtitles(subtitles.map((subtitle, index) => ({
                    id: subtitle.id || `addon-subtitle-${index}`,
                    label: `${getLanguageLabel(subtitle.lang)} Subtitle`,
                    lang: subtitle.lang,
                    url: subtitle.url,
                })));
            })
            .catch(() => {
                if (cancelled) return;
                setAddonSubtitles([]);
            });

        return () => {
            cancelled = true;
        };
    }, [
        activeEpisodeId,
        addonsLoaded,
        installedAddons,
        launchState.episodeId,
        launchState.behaviorHints,
        launchState.id,
        launchState.type,
        meta,
        selectedSource,
    ]);

    const refreshTrackState = useCallback(async () => {
        if (!currentPlayerWindowLabel) return;

        const [aid, sid, trackList] = await Promise.all([
            getMpvProperty(currentPlayerWindowLabel, "aid", ["int64", "double", "string"]),
            getMpvProperty(currentPlayerWindowLabel, "sid", ["int64", "double", "string"]),
            getProperty<unknown>("track-list", "node", currentPlayerWindowLabel).catch(() => []),
        ]);
        const selectedAid = readNumericProperty(aid);
        const selectedSid = readNumericProperty(sid);
        const indexedTracks = await readIndexedMpvTracks(currentPlayerWindowLabel, selectedAid, selectedSid).catch(() => null);
        const nextTracks = indexedTracks && (indexedTracks.audioTracks.length > 0 || indexedTracks.subtitleTracks.length > 0)
            ? indexedTracks
            : normalizeMpvTracks(trackList, selectedAid, selectedSid);

        setAudioTracks(nextTracks.audioTracks);
        setSubtitleTracks(nextTracks.subtitleTracks);
        setSelectedAudioTrackId(nextTracks.audioTracks.find((track) => track.selected)?.id || "auto");
        setSelectedSubtitleTrackId(nextTracks.subtitleTracks.find((track) => track.selected)?.id || "off");
    }, [currentPlayerWindowLabel]);

    const syncPlaybackState = useCallback(async () => {
        if (!currentPlayerWindowLabel) return;

        const [pause, timePos, playbackTime, duration, volume, mute, mediaTitle, playlistCount, playlistPosition, cacheDuration] = await Promise.all([
            getMpvProperty(currentPlayerWindowLabel, "pause", ["flag", "string"]),
            getMpvProperty(currentPlayerWindowLabel, "time-pos", ["double", "int64", "string"]),
            getMpvProperty(currentPlayerWindowLabel, "playback-time", ["double", "int64", "string"]),
            getMpvProperty(currentPlayerWindowLabel, "duration", ["double", "int64", "string"]),
            getMpvProperty(currentPlayerWindowLabel, "volume", ["double", "int64", "string"]),
            getMpvProperty(currentPlayerWindowLabel, "mute", ["flag", "string"]),
            getMpvProperty(currentPlayerWindowLabel, "media-title", ["string"]),
            getMpvProperty(currentPlayerWindowLabel, "playlist-count", ["int64", "double", "string"]),
            getMpvProperty(currentPlayerWindowLabel, "playlist-pos-1", ["int64", "double", "string"]),
            getMpvProperty(currentPlayerWindowLabel, "demuxer-cache-duration", ["double", "int64", "string"]),
        ]);

        const nextPause = readBooleanProperty(pause);
        const nextTimePos = readNumericProperty(timePos) ?? readNumericProperty(playbackTime);
        const nextDuration = readNumericProperty(duration);
        const nextVolume = readNumericProperty(volume);
        const nextMute = readBooleanProperty(mute);
        const nextMediaTitle = readStringProperty(mediaTitle);
        const nextPlaylistCount = readNumericProperty(playlistCount);
        const nextPlaylistPosition = readNumericProperty(playlistPosition);
        const nextCacheDuration = readNumericProperty(cacheDuration);
        const sampledAt = Date.now();

        setPlaybackState((current) => ({
            ...current,
            pause: nextPause ?? current.pause,
            timePos: (() => {
                if (nextTimePos !== null) {
                    playbackClockRef.current = { sampledAt, timePos: nextTimePos };
                    return nextTimePos;
                }

                if (current.pause || current.duration <= 0 || playbackClockRef.current.sampledAt <= 0) {
                    return current.timePos;
                }

                return Math.min(current.duration, playbackClockRef.current.timePos + ((sampledAt - playbackClockRef.current.sampledAt) / 1000));
            })(),
            duration: nextDuration ?? current.duration,
            volume: nextVolume ?? current.volume,
            mute: nextMute ?? current.mute,
            mediaTitle: nextMediaTitle || current.mediaTitle,
            playlistCount: nextPlaylistCount ?? current.playlistCount,
            playlistPosition: nextPlaylistPosition ?? current.playlistPosition,
            cacheDuration: nextCacheDuration ?? current.cacheDuration,
        }));
    }, [currentPlayerWindowLabel]);

    const resolvedSource = useMemo(() => {
        if (!selectedSource) {
            return null;
        }

        if (selectedSource.kind === "local") {
            return {
                kind: "local" as const,
                playbackUrl: meta?.localPath || selectedSource.url || launchState.playbackUrl || "",
                subtitles: mergeSubtitleOptions(selectedSource.subtitles, addonSubtitles),
                requestHeaders: null,
                note: meta?.localPath || selectedSource.url || launchState.playbackUrl
                    ? "Playing the local file directly through libmpv."
                    : "The local file path is missing.",
            };
        }

        if (selectedSource.kind === "torrent") {
            const torrentUrl = getTorrentPlaybackUrl(selectedSource.stream || {});
            return {
                kind: "direct" as const,
                playbackUrl: torrentUrl || selectedSource.url || launchState.playbackUrl || "",
                subtitles: mergeSubtitleOptions(selectedSource.subtitles, addonSubtitles),
                requestHeaders: selectedSource.requestHeaders || null,
                note: torrentUrl
                    ? "Torrent playback is routed through the local Stremio-compatible stream server."
                    : "This torrent source does not expose a playable file index.",
            };
        }

        if (selectedSource.kind === "youtube" && selectedSource.ytId) {
            return {
                kind: "youtube" as const,
                playbackUrl: selectedSource.ytId.startsWith("http")
                    ? selectedSource.ytId
                    : `https://www.youtube.com/watch?v=${selectedSource.ytId}`,
                subtitles: mergeSubtitleOptions(selectedSource.subtitles, addonSubtitles),
                requestHeaders: selectedSource.requestHeaders || null,
                note: "YouTube playback is delegated to mpv's network backend.",
            };
        }

        const playbackUrl = selectedSource.url || launchState.playbackUrl || "";

        if (!playbackUrl) {
            return {
                kind: selectedSource.kind,
                playbackUrl: "",
                subtitles: mergeSubtitleOptions(selectedSource.subtitles, addonSubtitles),
                requestHeaders: selectedSource.requestHeaders || null,
                note: "The selected source does not provide a playable URL.",
            };
        }

        return {
            kind: selectedSource.kind,
            playbackUrl,
            subtitles: mergeSubtitleOptions(selectedSource.subtitles, addonSubtitles),
            requestHeaders: selectedSource.requestHeaders || null,
            note: selectedSource.requestHeaders
                ? "Loading the source directly with request headers passed to Goblin Player."
                : undefined,
        };
    }, [addonSubtitles, launchState.playbackUrl, meta?.localPath, selectedSource]);

    const inlineSourceError = resolvedSource && !resolvedSource.playbackUrl
        ? resolvedSource.note || "The selected source is not playable."
        : null;

    const currentProgressPayload = useMemo(() => {
        if (!launchState.progress || !resolvedSource?.playbackUrl) return launchState.progress;
        return {
            ...launchState.progress,
            playbackUrl: resolvedSource.playbackUrl,
            requestHeaders: resolvedSource.requestHeaders || null,
            subtitles: resolvedSource.subtitles,
        };
    }, [launchState.progress, resolvedSource]);

    const playNextEpisode = useCallback(() => {
        if (!preferences.autoPlayNextEpisode || !meta || meta.type !== "series" || !nextEpisode) return false;
        const nextIndex = meta.videos?.findIndex((video) => video.id === nextEpisode.id) ?? -1;
        const followingEpisode = nextIndex >= 0 ? meta.videos?.[nextIndex + 1] || null : null;
        const sourceIndex = typeof launchState.sourceIndex === "number" ? launchState.sourceIndex : 0;
        const episodeTitle = `S${nextEpisode.season}E${nextEpisode.episode}: ${nextEpisode.name || nextEpisode.title || `Episode ${nextEpisode.episode}`}`;

        setActiveEpisodeId(nextEpisode.id);
        setSelectedSourceId(`stream-${sourceIndex}`);
        setLaunchState((current) => ({
            ...current,
            episodeId: nextEpisode.id,
            sourceIndex,
            title: `${meta.name} - ${episodeTitle}`,
            sourceLabel: null,
            sourceDescription: episodeTitle,
            sourceKind: null,
            playbackUrl: null,
            requestHeaders: null,
            subtitles: [],
            behaviorHints: null,
            resumeTime: null,
            progress: current.progress
                ? {
                    ...current.progress,
                    itemKey: `${current.type}:${current.id}:${nextEpisode.id}`,
                    episodeId: nextEpisode.id,
                    episodeTitle,
                    season: nextEpisode.season,
                    episode: nextEpisode.episode,
                    title: `${meta.name} - ${episodeTitle}`,
                    sourceIndex,
                    playbackUrl: null,
                    requestHeaders: null,
                    subtitles: [],
                    behaviorHints: null,
                    nextItemKey: followingEpisode ? `${current.type}:${current.id}:${followingEpisode.id}` : null,
                    nextEpisodeId: followingEpisode?.id || null,
                    nextEpisodeTitle: followingEpisode
                        ? `S${followingEpisode.season}E${followingEpisode.episode}: ${followingEpisode.name || followingEpisode.title || `Episode ${followingEpisode.episode}`}`
                        : null,
                    nextSeason: followingEpisode?.season || null,
                    nextEpisode: followingEpisode?.episode || null,
                }
                : null,
        }));
        return true;
    }, [launchState.sourceIndex, meta, nextEpisode, preferences.autoPlayNextEpisode, setActiveEpisodeId]);

    useEffect(() => {
        if (!desktopShell || !currentPlayerWindowLabel || !nativePlaybackRequestActive || !resolvedSource) return;
        if (!resolvedSource.playbackUrl) return;

        const sourceKey = JSON.stringify({
            windowLabel: currentPlayerWindowLabel,
            playbackUrl: resolvedSource.playbackUrl,
            headers: resolvedSource.requestHeaders || null,
        });

        if (initializedPlaybackKeyRef.current === sourceKey) return;

        let disposed = false;
        const runId = ++mpvInitRunIdRef.current;
        const isCurrentRun = () =>
            !disposed && runId === mpvInitRunIdRef.current;

        const bootstrap = async () => {
            let lastError: unknown = null;
            initializedPlaybackKeyRef.current = sourceKey;
            syncedSubtitleKeyRef.current = null;
            hasActiveMpvSessionRef.current = false;
            debugPlayerEvent("bootstrap-start", {
                windowLabel: currentPlayerWindowLabel,
                playbackUrl: resolvedSource.playbackUrl,
                kind: resolvedSource.kind,
            });
            setPlayerReady(false);
            setNativeMediaReady(false);
            setPlaybackBackend(null);
            setAudioTracks([]);
            setSubtitleTracks([]);
            setSelectedAudioTrackId("auto");
            setSelectedSubtitleTrackId("off");
            setPlaybackState((current) => ({
                ...current,
                pause: false,
                timePos: 0,
                duration: 0,
                mediaTitle: "",
            }));
            setPlayerLoading(true);
            setPlayerMessage(resolvedSource.note || null);
            setPlayerError(null);

            console.info("[native-player] bootstrap source", {
                kind: resolvedSource.kind,
                windowLabel: currentPlayerWindowLabel,
                hasHeaders: Boolean(resolvedSource.requestHeaders && Object.keys(resolvedSource.requestHeaders).length),
                subtitleCount: resolvedSource.subtitles.length,
                playbackUrl: resolvedSource.playbackUrl,
            });

            if (!preferences.autoPlayNextEpisode) try {
                await invoke("launch_standalone_mpv", {
                    request: {
                        playbackUrl: resolvedSource.playbackUrl,
                        title: launchState.title || meta?.name || "Goblin Player",
                        requestHeaders: resolvedSource.requestHeaders || null,
                        subtitles: resolvedSource.subtitles,
                        resumeTime: launchState.resumeTime,
                        progress: currentProgressPayload,
                        preferredLanguage: launchState.preferredLanguage,
                    },
                });

                if (!isCurrentRun()) return;

                hasActiveMpvSessionRef.current = true;
                setPlaybackBackend("native");
                setPlayerReady(true);
                setNativeMediaReady(true);
                setPlayerLoading(false);
                setPlayerMessage(null);
                await getCurrentWebviewWindow().hide().catch(() => undefined);
                debugPlayerEvent("standalone-mpv-launched", {
                    windowLabel: currentPlayerWindowLabel,
                    playbackUrl: resolvedSource.playbackUrl,
                    subtitleCount: resolvedSource.subtitles.length,
                });
                return;
            } catch (standaloneError) {
                console.warn("[native-player] standalone mpv launch failed, falling back to libmpv", standaloneError);
                debugPlayerEvent("standalone-mpv-fallback", {
                    windowLabel: currentPlayerWindowLabel,
                    error: formatUnknownError(standaloneError, "unknown-standalone-mpv-error"),
                });
            }

            try {
                await invoke("bootstrap_native_player", {
                    request: {
                        windowLabel: currentPlayerWindowLabel,
                        requestHeaders: resolvedSource.requestHeaders || null,
                        forceReinitialize: true,
                    },
                });

                if (resolvedSource.requestHeaders && Object.keys(resolvedSource.requestHeaders).length > 0) {
                    const headerFields = Object.entries(resolvedSource.requestHeaders)
                        .filter(([, value]) => Boolean(value))
                        .map(([key, value]) => `${key}: ${value}`)
                        .join(", ");

                    if (headerFields) {
                        await setProperty("file-local-options/http-header-fields", headerFields, currentPlayerWindowLabel).catch(() => undefined);
                        await setProperty("http-header-fields", headerFields, currentPlayerWindowLabel).catch(() => undefined);
                    }
                }

                const languagePriority = mpvLanguagePriority(launchState.preferredLanguage);
                if (languagePriority) {
                    await setProperty("alang", languagePriority, currentPlayerWindowLabel).catch(() => undefined);
                    await setProperty("slang", languagePriority, currentPlayerWindowLabel).catch(() => undefined);
                }

                await withTimeout(
                    command("stop", [], currentPlayerWindowLabel).catch(() => undefined),
                    2500,
                    "Timed out while stopping the previous source.",
                ).catch(() => undefined);

                await withTimeout(
                    command("loadfile", [resolvedSource.playbackUrl, "replace"], currentPlayerWindowLabel),
                    15000,
                    "Timed out while asking the native player to load the selected source.",
                );

                if (launchState.resumeTime && launchState.resumeTime > 5) {
                    await command("seek", [launchState.resumeTime, "absolute", "exact"], currentPlayerWindowLabel).catch(() => undefined);
                }

                await setVideoMarginRatio({ left: 0, right: 0, top: 0, bottom: 0 }, currentPlayerWindowLabel).catch(() => undefined);
                await setProperty("vid", "auto", currentPlayerWindowLabel).catch(() => undefined);
                await setProperty("aid", "auto", currentPlayerWindowLabel).catch(() => undefined);
                await setProperty("pause", false, currentPlayerWindowLabel).catch(() => undefined);
                await setProperty("sid", "no", currentPlayerWindowLabel).catch(() => undefined);

                if (!isCurrentRun()) return;

                hasActiveMpvSessionRef.current = true;
                setPlaybackBackend("native");
                setPlayerReady(true);
                setNativeMediaReady(true);
                setPlayerLoading(false);
                setPlayerMessage(null);
                await getCurrentWebviewWindow().hide().catch(() => undefined);
                const snapshot = await waitForNativeMediaSnapshot(currentPlayerWindowLabel, isCurrentRun);
                if (!isCurrentRun()) return;

                await syncPlaybackState().catch(() => undefined);
                await refreshTrackState().catch(() => undefined);
                const mediaReady = isNativeMediaReady(snapshot);
                setNativeMediaReady((current) => current || mediaReady);
                if (snapshot) {
                    console.info("[native-player] post-load snapshot", snapshot);
                    debugPlayerEvent(isNativeMediaReady(snapshot) ? "bootstrap-success" : "bootstrap-metadata-pending", {
                        windowLabel: currentPlayerWindowLabel,
                        snapshot,
                    });
                }
            } catch (error) {
                lastError = error;
                if (!isCurrentRun()) return;
                hasActiveMpvSessionRef.current = false;
                initializedPlaybackKeyRef.current = null;
                setPlayerReady(false);
                setNativeMediaReady(false);
                setPlaybackBackend(null);
                debugPlayerEvent("bootstrap-error", {
                    windowLabel: currentPlayerWindowLabel,
                    error: formatUnknownError(error, "unknown-bootstrap-error"),
                });

                const diagnostics = await invoke<LibmpvRuntimeDiagnostics>("diagnose_libmpv_runtime").catch(() => null);
                const diagnosticMessage = diagnostics ? formatLibmpvDiagnostics(diagnostics) : null;
                const bootstrapError = formatUnknownError(error, "Native playback unavailable for this source.");
                setPlayerError(
                    diagnosticMessage
                        ? `${bootstrapError} ${diagnosticMessage}`
                        : bootstrapError
                );

                if (lastError) {
                    console.warn(
                        "Native playback bootstrap failed.",
                        diagnosticMessage
                            ? `${formatUnknownError(lastError, "Unknown native playback error.")} ${diagnosticMessage}`
                            : formatUnknownError(lastError, "Unknown native playback error.")
                    );
                }
            } finally {
                if (isCurrentRun()) {
                    setPlayerLoading(false);
                }
            }
        };

        void bootstrap();

        return () => {
            disposed = true;
        };
    }, [currentPlayerWindowLabel, currentProgressPayload, desktopShell, launchState.preferredLanguage, launchState.resumeTime, launchState.title, meta?.name, nativePlaybackRequestActive, preferences.autoPlayNextEpisode, refreshTrackState, resolvedSource, syncPlaybackState]);

    useEffect(() => {
        if (!currentPlayerWindowLabel || !playerReady || playbackBackend !== "native") return;
        void setProperty("title", launchState.title || meta?.name || "Goblin Player", currentPlayerWindowLabel).catch(() => undefined);
    }, [currentPlayerWindowLabel, launchState.title, meta?.name, playbackBackend, playerReady]);

    useEffect(() => {
        if (!currentPlayerWindowLabel || !playerReady || playbackBackend !== "native") return;

        let cancelled = false;
        let eventUnlistenPromise: Promise<(() => void) | void> | null = null;
        let propertyUnlistenPromise: Promise<(() => void) | void> | null = null;
        const scheduledSyncs = new Set<number>();

        const syncNow = async () => {
            if (cancelled) return;
            await syncPlaybackState().catch(() => undefined);
            if (cancelled) return;
            await refreshTrackState().catch(() => undefined);
            if (cancelled) return;
            const snapshot = await invoke<NativePlayerDebugSnapshot>("get_native_player_debug_snapshot", {
                windowLabel: currentPlayerWindowLabel,
            }).catch(() => null);
            if (isNativeMediaReady(snapshot)) {
                setNativeMediaReady(true);
                setPlayerLoading(false);
                setPlayerMessage(null);
            }
        };

        const scheduleWarmupSync = () => {
            for (const delay of [120, 350, 800, 1500, 2500]) {
                const timeout = window.setTimeout(() => {
                    scheduledSyncs.delete(timeout);
                    void syncNow().catch(() => undefined);
                }, delay);
                scheduledSyncs.add(timeout);
            }
        };

        void syncNow();
        scheduleWarmupSync();

        const interval = window.setInterval(() => {
            void syncNow().catch(() => undefined);
        }, 1000);

        propertyUnlistenPromise = observeProperties(observedPlaybackProperties, (event) => {
            if (cancelled) return;

            switch (event.name) {
                case "pause":
                    setPlaybackState((current) => ({ ...current, pause: readBooleanProperty(event.data) ?? current.pause }));
                    break;
                case "time-pos":
                    setPlaybackState((current) => ({ ...current, timePos: readNumericProperty(event.data) ?? current.timePos }));
                    break;
                case "duration":
                    setPlaybackState((current) => ({ ...current, duration: readNumericProperty(event.data) ?? current.duration }));
                    break;
                case "volume":
                    setPlaybackState((current) => ({ ...current, volume: readNumericProperty(event.data) ?? current.volume }));
                    break;
                case "mute":
                    setPlaybackState((current) => ({ ...current, mute: readBooleanProperty(event.data) ?? current.mute }));
                    break;
                case "media-title":
                    setPlaybackState((current) => ({ ...current, mediaTitle: readStringProperty(event.data) || current.mediaTitle }));
                    break;
                case "playlist-count":
                    setPlaybackState((current) => ({ ...current, playlistCount: readNumericProperty(event.data) ?? current.playlistCount }));
                    break;
                case "playlist-pos-1":
                    setPlaybackState((current) => ({ ...current, playlistPosition: readNumericProperty(event.data) ?? current.playlistPosition }));
                    break;
                case "demuxer-cache-duration":
                    setPlaybackState((current) => ({ ...current, cacheDuration: readNumericProperty(event.data) ?? current.cacheDuration }));
                    break;
                case "aid":
                case "sid":
                case "track-list":
                    void refreshTrackState().catch(() => undefined);
                    break;
                default:
                    break;
            }
        }, currentPlayerWindowLabel).catch(() => undefined);

        eventUnlistenPromise = listenEvents((event) => {
            if (cancelled) return;

            switch (event.event) {
                case "file-loaded":
                case "playback-restart":
                case "video-reconfig":
                case "audio-reconfig":
                case "seek":
                    setNativeMediaReady(true);
                    setPlayerLoading(false);
                    setPlayerMessage(null);
                    scheduleWarmupSync();
                    void syncNow();
                    break;
                case "end-file":
                    scheduleWarmupSync();
                    void syncNow();
                    window.setTimeout(() => {
                        if (!cancelled) {
                            playNextEpisode();
                        }
                    }, 800);
                    break;
                default:
                    break;
            }
        }, currentPlayerWindowLabel).catch(() => undefined);

        return () => {
            cancelled = true;
            window.clearInterval(interval);
            for (const timeout of scheduledSyncs) {
                window.clearTimeout(timeout);
            }
            void eventUnlistenPromise?.then((unlisten) => unlisten?.()).catch(() => undefined);
            void propertyUnlistenPromise?.then((unlisten) => unlisten?.()).catch(() => undefined);
        };
    }, [currentPlayerWindowLabel, playbackBackend, playNextEpisode, playerReady, refreshTrackState, syncPlaybackState]);

    useEffect(() => {
        if (!currentProgressPayload || playbackBackend !== "native" || !playerReady) return;
        const { timePos, duration } = playbackState;
        if (!Number.isFinite(timePos) || timePos <= 0) return;

        const now = Date.now();
        const previous = lastProgressSaveRef.current;
        if (now - previous.savedAt < 5000 && Math.abs(timePos - previous.time) < 5) return;

        lastProgressSaveRef.current = { savedAt: now, time: timePos };
        void savePlaybackProgress(currentProgressPayload, timePos, duration, "native-player-sync").catch((error) => {
            console.warn("[native-player] failed to save playback progress", error);
        });
    }, [currentProgressPayload, playbackBackend, playbackState, playerReady]);

    useEffect(() => {
        latestProgressSnapshotRef.current = {
            progress: currentProgressPayload,
            timePos: playbackState.timePos,
            duration: playbackState.duration,
        };
    }, [currentProgressPayload, playbackState.duration, playbackState.timePos]);

    useEffect(() => {
        if (!desktopShell || !currentPlayerWindowLabel) return;
        void getCurrentWebviewWindow().isFullscreen().then(setFullscreen).catch(() => undefined);
    }, [currentPlayerWindowLabel, desktopShell]);

    useEffect(() => {
        const flushProgress = () => {
            const snapshot = latestProgressSnapshotRef.current;
            if (!snapshot.progress) return;
            void savePlaybackProgress(snapshot.progress, snapshot.timePos, snapshot.duration, "native-player-unload").catch(() => undefined);
        };

        window.addEventListener("beforeunload", flushProgress);
        return () => {
            window.removeEventListener("beforeunload", flushProgress);
            flushProgress();
        };
    }, []);

    useEffect(() => {
        if (!desktopShell || !currentPlayerWindowLabel || !playerReady) {
            queueMicrotask(() => setControlsVisible(true));
            return;
        }

        let idleTimer: number | null = null;
        const showChrome = () => {
            setControlsVisible(true);
            if (idleTimer !== null) {
                window.clearTimeout(idleTimer);
            }
            idleTimer = window.setTimeout(() => {
                setControlsVisible(false);
                setOpenPanel(null);
            }, chromeIdleDelayMs);
        };

        showChrome();
        window.addEventListener("mousemove", showChrome);
        window.addEventListener("mousedown", showChrome);
        window.addEventListener("keydown", showChrome);
        window.addEventListener("touchstart", showChrome, { passive: true });

        return () => {
            if (idleTimer !== null) {
                window.clearTimeout(idleTimer);
            }
            window.removeEventListener("mousemove", showChrome);
            window.removeEventListener("mousedown", showChrome);
            window.removeEventListener("keydown", showChrome);
            window.removeEventListener("touchstart", showChrome);
        };
    }, [currentPlayerWindowLabel, desktopShell, playerReady]);

    useEffect(() => {
        if (!desktopShell || !currentPlayerWindowLabel || !playerReady) return;

        void getCurrentWebviewWindow()
            .setIgnoreCursorEvents(!controlsVisible && !openPanel)
            .catch(() => undefined);

        return () => {
            void getCurrentWebviewWindow().setIgnoreCursorEvents(false).catch(() => undefined);
        };
    }, [controlsVisible, currentPlayerWindowLabel, desktopShell, openPanel, playerReady]);

    useEffect(() => {
        if (!currentPlayerWindowLabel || !playerReady || playbackBackend !== "native" || !resolvedSource) return;

        const subtitleKey = JSON.stringify({
            windowLabel: currentPlayerWindowLabel,
            playbackUrl: resolvedSource.playbackUrl,
            subtitles: resolvedSource.subtitles.map((subtitle) => ({
                url: subtitle.url,
                label: subtitle.label,
                lang: subtitle.lang,
            })),
        });

        if (syncedSubtitleKeyRef.current === subtitleKey) {
            return;
        }

        let cancelled = false;

        const syncExternalSubtitles = async () => {
            const indexedTracks = await readIndexedMpvTracks(currentPlayerWindowLabel, null, null).catch(() => null);
            const trackList = indexedTracks ? [] : await getProperty<unknown>("track-list", "node", currentPlayerWindowLabel).catch(() => []);
            const externalSubtitleTrackIds = indexedTracks
                ? indexedTracks.subtitleTracks.filter((track) => track.external && track.mpvTrackId !== null).map((track) => track.mpvTrackId)
                : takeTrackArray(trackList)
                    .filter((track) => {
                        const rawTrackId = readMpvObjectField(track, "id");
                        const rawTrackType = readMpvObjectField(track, "type");
                        const rawTrackExternal = readMpvObjectField(track, "external");
                        return readStringProperty(rawTrackType) === "sub"
                            && (readBooleanProperty(rawTrackExternal) ?? Boolean(rawTrackExternal))
                            && readNumericProperty(rawTrackId) !== null;
                    })
                    .map((track) => readNumericProperty(readMpvObjectField(track, "id")));

            for (const trackId of externalSubtitleTrackIds) {
                if (cancelled) return;
                if (trackId !== null) {
                    await command("sub-remove", [trackId], currentPlayerWindowLabel).catch(() => undefined);
                }
            }

            for (const subtitle of resolvedSource.subtitles) {
                if (cancelled) return;
                await command(
                    "sub-add",
                    [
                        subtitle.url,
                        "auto",
                        subtitle.label || "Subtitle",
                        subtitle.lang || "und",
                    ],
                    currentPlayerWindowLabel,
                ).catch(() => undefined);
            }

            if (cancelled) return;

            await setProperty("sid", "no", currentPlayerWindowLabel).catch(() => undefined);
            await refreshTrackState().catch(() => undefined);
            await delay(350);
            await refreshTrackState().catch(() => undefined);
            syncedSubtitleKeyRef.current = subtitleKey;
        };

        void syncExternalSubtitles();

        return () => {
            cancelled = true;
        };
    }, [currentPlayerWindowLabel, playbackBackend, playerReady, refreshTrackState, resolvedSource]);

    const nowPlayingLabel = (() => {
        if (!meta) return launchState.title || "Goblin Player";
        if (!activeEpisodeId || !meta.videos) return meta.name;
        const activeEpisode = meta.videos.find((video) => video.id === activeEpisodeId);
        return activeEpisode
            ? `${meta.name} - S${activeEpisode.season}E${activeEpisode.episode}`
            : meta.name;
    })();

    const canRenderFromPayload = Boolean(launchState.playbackUrl);
    const availableSubtitleTracks = useMemo(() => {
        const tracks = [...subtitleTracks];
        const seen = new Set(tracks.map((track) => `${track.language || ""}:${track.title || track.label}`));

        for (const subtitle of resolvedSource?.subtitles || []) {
            const key = `${subtitle.lang}:${subtitle.label || subtitle.url}`;
            if (seen.has(key)) continue;
            seen.add(key);
            tracks.push({
                id: `source-subtitle-${subtitle.id}`,
                label: subtitle.label || `${getLanguageLabel(subtitle.lang)} Subtitle`,
                kind: "subtitle",
                mpvTrackId: null,
                selected: selectedSubtitleTrackId === `source-subtitle-${subtitle.id}`,
                external: true,
                language: subtitle.lang,
                title: subtitle.label,
            });
        }

        return tracks;
    }, [resolvedSource?.subtitles, selectedSubtitleTrackId, subtitleTracks]);

    const handleAudioChange = async (trackId: string) => {
        if (!currentPlayerWindowLabel) return;

        setSelectedAudioTrackId(trackId);
        setOpenPanel(null);

        if (trackId === "auto") {
            await setProperty("aid", "auto", currentPlayerWindowLabel).catch(() => undefined);
            await refreshTrackState().catch(() => undefined);
            return;
        }

        const track = audioTracks.find((item) => item.id === trackId);
        if (track?.mpvTrackId === null || track?.mpvTrackId === undefined) return;
        await setProperty("aid", track.mpvTrackId, currentPlayerWindowLabel).catch(() => undefined);
        await refreshTrackState().catch(() => undefined);
    };

    const handleSubtitleChange = async (trackId: string) => {
        if (!currentPlayerWindowLabel) return;

        setSelectedSubtitleTrackId(trackId);
        setOpenPanel(null);

        if (trackId === "off") {
            await setProperty("sid", "no", currentPlayerWindowLabel).catch(() => undefined);
            await refreshTrackState().catch(() => undefined);
            return;
        }

        const sourceSubtitle = resolvedSource?.subtitles.find((subtitle) => `source-subtitle-${subtitle.id}` === trackId);
        if (sourceSubtitle) {
            await command(
                "sub-add",
                [
                    sourceSubtitle.url,
                    "select",
                    sourceSubtitle.label || "Subtitle",
                    sourceSubtitle.lang || "und",
                ],
                currentPlayerWindowLabel,
            ).catch(() => undefined);
            await refreshTrackState().catch(() => undefined);
            return;
        }

        const track = availableSubtitleTracks.find((item) => item.id === trackId);
        if (track?.mpvTrackId === null || track?.mpvTrackId === undefined) return;
        await setProperty("sid", track.mpvTrackId, currentPlayerWindowLabel).catch(() => undefined);
        await refreshTrackState().catch(() => undefined);
    };

    const handleSeek = async (direction: "forward" | "backward") => {
        if (!currentPlayerWindowLabel) return;

        await command("seek", [direction === "forward" ? 10 : -10, "relative"], currentPlayerWindowLabel).catch(() => undefined);
    };

    const handleTimelineSeek = async (value: number) => {
        if (!currentPlayerWindowLabel) return;

        const targetTime = Math.max(0, Math.min(value, playbackState.duration || 0));

        setPlaybackState((current) => ({
            ...current,
            timePos: targetTime,
        }));

        await command("seek", [targetTime, "absolute", "exact"], currentPlayerWindowLabel).catch(() => undefined);
    };

    const handlePauseToggle = async () => {
        if (!currentPlayerWindowLabel) return;

        const nextPause = !playbackState.pause;
        setPlaybackState((current) => ({ ...current, pause: nextPause }));
        await setProperty("pause", nextPause, currentPlayerWindowLabel).catch(() => undefined);
        await syncPlaybackState().catch(() => undefined);
    };

    const handleVolumeChange = async (value: number) => {
        if (!currentPlayerWindowLabel) return;

        const nextVolume = Math.max(0, Math.min(value, 130));
        setPlaybackState((current) => ({ ...current, volume: nextVolume }));
        await setProperty("volume", nextVolume, currentPlayerWindowLabel).catch(() => undefined);
        if (nextVolume > 0 && playbackState.mute) {
            setPlaybackState((current) => ({ ...current, mute: false }));
            await setProperty("mute", false, currentPlayerWindowLabel).catch(() => undefined);
        }
        await syncPlaybackState().catch(() => undefined);
    };

    const handleMuteToggle = async () => {
        if (!currentPlayerWindowLabel) return;

        const nextMute = !playbackState.mute;
        setPlaybackState((current) => ({ ...current, mute: nextMute }));
        await setProperty("mute", nextMute, currentPlayerWindowLabel).catch(() => undefined);
        await syncPlaybackState().catch(() => undefined);
    };

    const handleFullscreenToggle = async () => {
        const playerWindow = getCurrentWebviewWindow();
        const nextFullscreen = !fullscreen;
        setFullscreen(nextFullscreen);
        await playerWindow.setFullscreen(nextFullscreen).catch(() => setFullscreen(!nextFullscreen));
    };

    const handleWindowMinimize = () => {
        void getCurrentWebviewWindow().minimize().catch(() => undefined);
    };

    const handleWindowMaximize = () => {
        void getCurrentWebviewWindow().toggleMaximize().catch(() => undefined);
    };

    const handleWindowClose = () => {
        void handleBack();
    };

    const handleBack = async () => {
        if (desktopShell && currentPlayerWindowLabel && currentPlayerWindowLabel !== "main") {
            await getCurrentWebviewWindow().close().catch(() => undefined);
            return;
        }

        await router.push(`/detail/${encodeURIComponent(launchState.type)}/${encodeURIComponent(launchState.id)}`);
    };

    const selectedSubtitleIndex = availableSubtitleTracks.findIndex((track) => track.id === selectedSubtitleTrackId || track.selected);
    const trackIndicator = availableSubtitleTracks.length > 0
        ? `${selectedSubtitleIndex >= 0 ? selectedSubtitleIndex + 1 : "-"}/${availableSubtitleTracks.length}`
        : "-/-";
    const playlistIndicator = playbackState.playlistCount > 0
        ? `${playbackState.playlistPosition > 0 ? playbackState.playlistPosition : "-"}/${playbackState.playlistCount}`
        : "-/-";
    const cacheStatus = playbackState.cacheDuration !== null && Number.isFinite(playbackState.cacheDuration)
        ? `${Math.max(0, Math.round(playbackState.cacheDuration))}s`
        : "--";
    const remainingTime = Math.max(0, playbackState.duration - playbackState.timePos);
    const controller: GoblinPlayerController = {
        isPlaying: !playbackState.pause,
        currentTime: playbackState.timePos,
        duration: playbackState.duration,
        remainingTime,
        volume: playbackState.volume,
        muted: playbackState.mute,
        fullscreen,
        mediaTitle: playbackState.mediaTitle || nowPlayingLabel,
        trackIndicator,
        playlistIndicator,
        cacheStatus,
        playPause: () => void handlePauseToggle(),
        seek: (time) => void handleTimelineSeek(time),
        setVolume: (value) => void handleVolumeChange(value),
        toggleMute: () => void handleMuteToggle(),
        toggleFullscreen: () => void handleFullscreenToggle(),
        previous: () => void handleSeek("backward"),
        next: () => void handleSeek("forward"),
    };

    const panel = openPanel ? (
        <div className="absolute inset-0 z-50" onClick={() => setOpenPanel(null)}>
            <div
                className="absolute bottom-24 left-4 right-4 max-h-[62vh] overflow-hidden rounded-2xl border border-white/[0.08] bg-[#101415]/96 p-4 text-[#F3F5F4] shadow-[0_22px_80px_rgba(0,0,0,0.65)] backdrop-blur-2xl md:left-auto md:right-7 md:w-[460px]"
                onClick={(event) => event.stopPropagation()}
            >
                {openPanel === "sources" && (
                    <div>
                        <div className="mb-4 flex items-center justify-between gap-3">
                            <div>
                                <h4 className="text-base font-black">Sources</h4>
                                <p className="text-sm text-[#A8B0AA]">
                                    {streamsLoading && sourceOptions.length <= 1 && !canRenderFromPayload ? "Loading source metadata..." : `${sourceOptions.length} source${sourceOptions.length === 1 ? "" : "s"} available`}
                                </p>
                            </div>
                            <span className="h-2 w-2 rounded-full bg-[#5CFF2E]" />
                        </div>
                        <div className="max-h-[48vh] space-y-2 overflow-y-auto pr-1">
                            {sourceOptions.map((option) => {
                                const isActive = option.id === selectedSource?.id;
                                return (
                                    <button
                                        key={option.id}
                                        type="button"
                                        className={`w-full rounded-xl border p-3 text-left transition ${isActive ? "border-[#5CFF2E]/70 bg-[#5CFF2E]/12 text-[#F3F5F4]" : "border-white/[0.08] bg-white/[0.04] text-[#F3F5F4] hover:border-[#5CFF2E]/35"}`}
                                        onClick={() => {
                                            setSelectedSourceId(option.id);
                                            setSelectedAudioTrackId("auto");
                                            setSelectedSubtitleTrackId("off");
                                            setOpenPanel(null);
                                        }}
                                    >
                                        <div className="text-xs font-black uppercase tracking-[0.18em]">{option.label}</div>
                                        <div className="mt-1 text-sm leading-relaxed text-[#A8B0AA] line-clamp-3">{option.description}</div>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}

                {openPanel === "audio" && (
                    <div>
                        <h4 className="mb-4 text-base font-black">Audio Tracks</h4>
                        <div className="max-h-[48vh] space-y-2 overflow-y-auto pr-1">
                            <button
                                type="button"
                                className={`w-full rounded-xl border px-4 py-3 text-left text-sm font-semibold transition ${selectedAudioTrackId === "auto" ? "border-[#5CFF2E]/70 bg-[#5CFF2E]/12 text-[#F3F5F4]" : "border-white/[0.08] bg-white/[0.04] text-[#F3F5F4] hover:border-[#5CFF2E]/35"}`}
                                onClick={() => void handleAudioChange("auto")}
                            >
                                Auto / Default
                            </button>
                            {audioTracks.map((track) => (
                                <button
                                    key={track.id}
                                    type="button"
                                    className={`w-full rounded-xl border px-4 py-3 text-left text-sm font-semibold transition ${selectedAudioTrackId === track.id ? "border-[#5CFF2E]/70 bg-[#5CFF2E]/12 text-[#F3F5F4]" : "border-white/[0.08] bg-white/[0.04] text-[#F3F5F4] hover:border-[#5CFF2E]/35"}`}
                                    onClick={() => void handleAudioChange(track.id)}
                                >
                                    {track.label}
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                {openPanel === "subtitles" && (
                    <div>
                        <h4 className="mb-4 text-base font-black">Subtitles</h4>
                        <div className="max-h-[48vh] space-y-2 overflow-y-auto pr-1">
                            <button
                                type="button"
                                className={`w-full rounded-xl border px-4 py-3 text-left text-sm font-semibold transition ${selectedSubtitleTrackId === "off" ? "border-[#5CFF2E]/70 bg-[#5CFF2E]/12 text-[#F3F5F4]" : "border-white/[0.08] bg-white/[0.04] text-[#F3F5F4] hover:border-[#5CFF2E]/35"}`}
                                onClick={() => void handleSubtitleChange("off")}
                            >
                                Off
                            </button>
                            {availableSubtitleTracks.map((track) => (
                                <button
                                    key={track.id}
                                    type="button"
                                    className={`w-full rounded-xl border px-4 py-3 text-left text-sm font-semibold transition ${selectedSubtitleTrackId === track.id ? "border-[#5CFF2E]/70 bg-[#5CFF2E]/12 text-[#F3F5F4]" : "border-white/[0.08] bg-white/[0.04] text-[#F3F5F4] hover:border-[#5CFF2E]/35"}`}
                                    onClick={() => void handleSubtitleChange(track.id)}
                                >
                                    {track.label}
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                {openPanel === "style" && (
                    <div className="max-h-[52vh] space-y-4 overflow-y-auto pr-1">
                        <h4 className="text-base font-black">Subtitle Style</h4>
                        <label className="grid gap-2">
                            <span className="text-xs font-black uppercase tracking-[0.18em] text-[#A8B0AA]">Font</span>
                            <input
                                type="text"
                                className="rounded-xl border border-white/[0.08] bg-white/[0.04] px-4 py-3 text-sm text-[#F3F5F4] outline-none focus:border-[#5CFF2E]/50"
                                value={subtitleSettings.font}
                                onChange={(event) => setSubtitleSettings((current) => ({ ...current, font: event.target.value }))}
                            />
                        </label>
                        <label className="grid gap-2">
                            <span className="text-xs font-black uppercase tracking-[0.18em] text-[#A8B0AA]">Text Size</span>
                            <input type="range" min={28} max={84} value={subtitleSettings.size} className="goblin-range h-4" onChange={(event) => setSubtitleSettings((current) => ({ ...current, size: Number(event.target.value) }))} />
                        </label>
                        <label className="grid gap-2">
                            <span className="text-xs font-black uppercase tracking-[0.18em] text-[#A8B0AA]">Text Color</span>
                            <input type="color" className="h-11 w-full rounded-xl border border-white/[0.08] bg-black/40 p-1" value={subtitleSettings.color} onChange={(event) => setSubtitleSettings((current) => ({ ...current, color: event.target.value }))} />
                        </label>
                        <label className="grid gap-2">
                            <span className="text-xs font-black uppercase tracking-[0.18em] text-[#A8B0AA]">Background Color</span>
                            <input type="color" className="h-11 w-full rounded-xl border border-white/[0.08] bg-black/40 p-1" value={subtitleSettings.backgroundColor} onChange={(event) => setSubtitleSettings((current) => ({ ...current, backgroundColor: event.target.value }))} />
                        </label>
                        <label className="grid gap-2">
                            <span className="text-xs font-black uppercase tracking-[0.18em] text-[#A8B0AA]">Background Opacity</span>
                            <input type="range" min={0} max={100} value={subtitleSettings.backgroundOpacity} className="goblin-range h-4" onChange={(event) => setSubtitleSettings((current) => ({ ...current, backgroundOpacity: Number(event.target.value) }))} />
                        </label>
                        <label className="grid gap-2">
                            <span className="text-xs font-black uppercase tracking-[0.18em] text-[#A8B0AA]">Delay (seconds)</span>
                            <input type="number" min={-30} max={30} step={0.1} className="rounded-xl border border-white/[0.08] bg-white/[0.04] px-4 py-3 text-sm text-[#F3F5F4] outline-none focus:border-[#5CFF2E]/50" value={subtitleSettings.delay} onChange={(event) => setSubtitleSettings((current) => ({ ...current, delay: Number(event.target.value) }))} />
                        </label>
                    </div>
                )}
            </div>
        </div>
    ) : null;

    if (!desktopEnvironmentResolved) {
        return (
            <main className="fixed inset-0 flex items-center justify-center bg-black px-6 text-center text-white">
                <div className="rounded-[2rem] border border-white/10 bg-black/70 px-8 py-10 backdrop-blur-2xl">
                    <span className="material-symbols-outlined animate-spin text-4xl text-white/35">progress_activity</span>
                </div>
            </main>
        );
    }

    if (!desktopShell) {
        return (
            <main className="fixed inset-0 flex items-center justify-center bg-black px-6 text-center text-white">
                <div className="max-w-xl rounded-[2rem] border border-white/10 bg-white/5 p-8">
                    <h1 className="text-2xl font-black">Goblin Player is desktop-only</h1>
                    <p className="mt-3 text-sm text-white/60">
                        Open this route from the MediaHoard desktop shell to use the libmpv-based Goblin Player.
                    </p>
                </div>
            </main>
        );
    }

    if (!currentPlayerWindowLabel) {
        return (
            <main className="fixed inset-0 flex items-center justify-center bg-black px-6 text-center text-white">
                <div className="rounded-[2rem] border border-white/10 bg-black/70 px-8 py-10 backdrop-blur-2xl">
                    <span className="material-symbols-outlined animate-spin text-4xl text-white/35">progress_activity</span>
                </div>
            </main>
        );
    }

    if (!canRenderFromPayload && (!isFullyLoaded || metaLoading)) {
        return (
            <main className="fixed inset-0 flex items-center justify-center bg-transparent">
                <span className="material-symbols-outlined animate-spin text-4xl text-white/35">progress_activity</span>
            </main>
        );
    }

    if (!meta && !canRenderFromPayload) {
        return (
            <main className="fixed inset-0 flex items-center justify-center bg-transparent px-6 text-center text-white">
                <div className="rounded-[2rem] border border-white/10 bg-black/70 px-8 py-10 backdrop-blur-2xl">
                    <h1 className="text-2xl font-black">Nothing to play</h1>
                    <p className="mt-3 text-sm text-white/55">The selected media could not be loaded.</p>
                </div>
            </main>
        );
    }

    return (
        <>
            <style jsx global>{goblinPlayerRangeStyles}</style>
            <PlayerShell
                iconSrc={goblinIcon}
                controller={controller}
                visible={controlsVisible || !nativeMediaReady || Boolean(openPanel)}
                loading={playerLoading && !nativeMediaReady}
                message={!nativeMediaReady ? playerMessage : null}
                error={playerError || inlineSourceError}
                panel={panel}
                onRevealControls={() => setControlsVisible(true)}
                onMinimize={handleWindowMinimize}
                onMaximize={handleWindowMaximize}
                onClose={handleWindowClose}
                onOpenTracks={() => setOpenPanel((current) => current === "subtitles" ? null : "subtitles")}
                onOpenQueue={() => setOpenPanel((current) => current === "sources" ? null : "sources")}
                onOpenAudio={() => setOpenPanel((current) => current === "audio" ? null : "audio")}
                onOpenStyle={() => setOpenPanel((current) => current === "style" ? null : "style")}
            />
        </>
    );

}
