export type PlayerSubtitlePayload = {
    id: string;
    label: string;
    lang: string;
    url: string;
};

export type PlayerLaunchPayload = {
    type: string;
    id: string;
    sourceIndex?: number | null;
    episodeId?: string | null;
    title?: string | null;
    sourceLabel?: string | null;
    sourceDescription?: string | null;
    sourceKind?: string | null;
    playbackUrl?: string | null;
    requestHeaders?: Record<string, string> | null;
    subtitles?: PlayerSubtitlePayload[];
    behaviorHints?: {
        videoHash?: string | null;
        videoSize?: number | null;
    } | null;
    resumeTime?: number | null;
    progress?: PlayerProgressPayload | null;
    preferredLanguage?: string | null;
};

export type PlayerQuery = PlayerLaunchPayload & {
    sourceIndex: number | null;
    episodeId: string | null;
    title: string | null;
    sourceLabel: string | null;
    sourceDescription: string | null;
    sourceKind: string | null;
    playbackUrl: string | null;
    requestHeaders: Record<string, string> | null;
    subtitles: PlayerSubtitlePayload[];
    behaviorHints: {
        videoHash?: string | null;
        videoSize?: number | null;
    } | null;
    resumeTime: number | null;
    progress: PlayerProgressPayload | null;
    preferredLanguage: string | null;
};

export type PlayerProgressPayload = {
    storageKey: string;
    itemKey: string;
    type: string;
    id: string;
    title: string;
    poster?: string | null;
    episodeId?: string | null;
    episodeTitle?: string | null;
    season?: number | null;
    episode?: number | null;
    sourceIndex?: number | null;
    sourceLabel?: string | null;
    playbackUrl?: string | null;
    requestHeaders?: Record<string, string> | null;
    subtitles?: PlayerSubtitlePayload[];
    behaviorHints?: {
        videoHash?: string | null;
        videoSize?: number | null;
    } | null;
    nextItemKey?: string | null;
    nextEpisodeId?: string | null;
    nextEpisodeTitle?: string | null;
    nextSeason?: number | null;
    nextEpisode?: number | null;
};

export type NativeTrackOption = {
    id: string;
    label: string;
    kind: "audio" | "subtitle";
    mpvTrackId: number | null;
    selected: boolean;
    external: boolean;
    language?: string;
    title?: string;
};

export type NativeSubtitleSettings = {
    font: string;
    size: number;
    color: string;
    backgroundColor: string;
    backgroundOpacity: number;
    delay: number;
};
