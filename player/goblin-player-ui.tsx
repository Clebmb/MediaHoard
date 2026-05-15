"use client";

import Image, { type StaticImageData } from "next/image";
import type { CSSProperties, ReactNode } from "react";

export type GoblinPlayerController = {
    isPlaying: boolean;
    currentTime: number;
    duration: number;
    remainingTime: number;
    volume: number;
    muted: boolean;
    fullscreen: boolean;
    mediaTitle: string;
    trackIndicator: string;
    playlistIndicator: string;
    cacheStatus: string;
    playPause: () => void;
    seek: (time: number) => void;
    setVolume: (value: number) => void;
    toggleMute: () => void;
    toggleFullscreen: () => void;
    previous: () => void;
    next: () => void;
};

type PlayerShellProps = {
    iconSrc: string | StaticImageData;
    controller: GoblinPlayerController;
    visible: boolean;
    loading: boolean;
    message: string | null;
    error: string | null;
    panel: ReactNode;
    onRevealControls: () => void;
    onMinimize: () => void;
    onMaximize: () => void;
    onClose: () => void;
    onOpenTracks: () => void;
    onOpenQueue: () => void;
    onOpenAudio: () => void;
    onOpenStyle: () => void;
};

const accent = "#5CFF2E";

const formatTime = (value: number) => {
    if (!Number.isFinite(value) || value <= 0) return "0:00";
    const totalSeconds = Math.floor(value);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    if (hours > 0) {
        return `${hours}:${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
    }

    return `${minutes}:${seconds.toString().padStart(2, "0")}`;
};

export const PlayerShell = ({
    iconSrc,
    controller,
    visible,
    loading,
    message,
    error,
    panel,
    onRevealControls,
    onMinimize,
    onMaximize,
    onClose,
    onOpenTracks,
    onOpenQueue,
    onOpenAudio,
    onOpenStyle,
}: PlayerShellProps) => {
    return (
        <section
            onMouseMove={onRevealControls}
            onMouseDown={onRevealControls}
            className="fixed inset-0 overflow-hidden bg-[#050707] text-[#F3F5F4]"
        >
            <VideoSurface />
            <TitleBar
                iconSrc={iconSrc}
                onMinimize={onMinimize}
                onMaximize={onMaximize}
                onClose={onClose}
            />

            {(loading || message || error) && (
                <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center px-6">
                    <div className="max-w-xl rounded-2xl border border-white/[0.08] bg-[#101415]/90 px-6 py-5 text-center shadow-[0_22px_80px_rgba(0,0,0,0.55)] backdrop-blur-xl">
                        {loading && (
                            <div className="mb-2 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-[#A8B0AA]">
                                <span className="material-symbols-outlined animate-spin text-[18px] text-[#5CFF2E]">progress_activity</span>
                                Loading Source
                            </div>
                        )}
                        {message && <p className="text-sm text-[#A8B0AA]">{message}</p>}
                        {error && <p className="text-sm text-[#F3F5F4]">{error}</p>}
                    </div>
                </div>
            )}

            {panel}

            <div
                className={`absolute inset-x-0 bottom-0 z-30 px-4 pb-4 transition-opacity duration-200 md:px-7 md:pb-7 ${visible ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"}`}
            >
                <PlayerControls
                    controller={controller}
                    onOpenTracks={onOpenTracks}
                    onOpenQueue={onOpenQueue}
                    onOpenAudio={onOpenAudio}
                    onOpenStyle={onOpenStyle}
                />
            </div>
        </section>
    );
};

const TitleBar = ({
    iconSrc,
    onMinimize,
    onMaximize,
    onClose,
}: Pick<PlayerShellProps, "iconSrc" | "onMinimize" | "onMaximize" | "onClose">) => (
    <header
        data-tauri-drag-region
        className="absolute inset-x-0 top-0 z-40 grid h-11 grid-cols-[1fr_auto_1fr] items-center border-b border-white/[0.08] bg-[#050707]/96 px-3 shadow-[0_8px_28px_rgba(0,0,0,0.45)]"
    >
        <div data-tauri-drag-region className="flex min-w-0 items-center">
            <Image
                src={iconSrc}
                alt="Goblin Player"
                width={24}
                height={24}
                priority
                className="h-6 w-6 shrink-0 object-contain"
            />
        </div>
        <div data-tauri-drag-region className="select-none text-[13px] font-black uppercase tracking-[0.24em] text-[#F3F5F4]">
            GOBLIN PLAYER
        </div>
        <WindowControls onMinimize={onMinimize} onMaximize={onMaximize} onClose={onClose} />
    </header>
);

const WindowControls = ({
    onMinimize,
    onMaximize,
    onClose,
}: Pick<PlayerShellProps, "onMinimize" | "onMaximize" | "onClose">) => (
    <div className="flex justify-end gap-1">
        <IconButton label="Minimize" icon="remove" variant="window" onClick={onMinimize} />
        <IconButton label="Maximize" icon="crop_square" variant="window" onClick={onMaximize} />
        <IconButton label="Close" icon="close" variant="close" onClick={onClose} />
    </div>
);

const VideoSurface = () => (
    <div className="absolute inset-x-0 bottom-0 top-11 bg-black">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-14 bg-[linear-gradient(180deg,rgba(0,0,0,0.42),transparent)]" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-36 bg-[linear-gradient(0deg,rgba(0,0,0,0.7),transparent)]" />
    </div>
);

const PlayerControls = ({
    controller,
    onOpenTracks,
    onOpenQueue,
    onOpenAudio,
    onOpenStyle,
}: Pick<PlayerShellProps, "controller" | "onOpenTracks" | "onOpenQueue" | "onOpenAudio" | "onOpenStyle">) => (
    <div className="mx-auto grid w-full max-w-[1280px] grid-cols-[auto_auto_1fr_auto] items-center gap-3 rounded-2xl border border-white/[0.08] bg-[#101415]/94 px-4 py-3 shadow-[0_18px_60px_rgba(0,0,0,0.62)] backdrop-blur-xl max-lg:grid-cols-[auto_1fr_auto] max-sm:grid-cols-1">
        <div className="flex items-center gap-2">
            <IconButton label="Skip back" icon="skip_previous" onClick={controller.previous} />
            <IconButton
                label={controller.isPlaying ? "Pause" : "Play"}
                icon={controller.isPlaying ? "pause" : "play_arrow"}
                variant="primary"
                onClick={controller.playPause}
            />
            <IconButton label="Skip forward" icon="skip_next" onClick={controller.next} />
        </div>

        <span className="min-w-12 text-right text-xs font-semibold tabular-nums text-[#F3F5F4] max-sm:text-left">
            {formatTime(controller.currentTime)}
        </span>

        <SeekBar
            currentTime={controller.currentTime}
            duration={controller.duration}
            onSeek={controller.seek}
        />

        <div className="flex items-center justify-end gap-3 max-lg:col-span-3 max-sm:col-span-1 max-sm:flex-wrap max-sm:justify-start">
            <span className="min-w-14 text-xs font-semibold tabular-nums text-[#A8B0AA]">
                -{formatTime(controller.remainingTime)}
            </span>
            <StatusIndicators
                trackIndicator={controller.trackIndicator}
                playlistIndicator={controller.playlistIndicator}
                cacheStatus={controller.cacheStatus}
                onOpenTracks={onOpenTracks}
                onOpenQueue={onOpenQueue}
                onOpenAudio={onOpenAudio}
                onOpenStyle={onOpenStyle}
            />
            <VolumeControl
                volume={controller.volume}
                muted={controller.muted}
                onVolumeChange={controller.setVolume}
                onToggleMute={controller.toggleMute}
            />
            <IconButton
                label="Fullscreen"
                icon={controller.fullscreen ? "fullscreen_exit" : "fullscreen"}
                onClick={controller.toggleFullscreen}
            />
        </div>
    </div>
);

const SeekBar = ({
    currentTime,
    duration,
    onSeek,
}: {
    currentTime: number;
    duration: number;
    onSeek: (time: number) => void;
}) => {
    const safeDuration = Math.max(duration, 0);
    const safeTime = Math.max(0, Math.min(currentTime, safeDuration || 0));
    const percentage = safeDuration > 0 ? (safeTime / safeDuration) * 100 : 0;

    return (
        <input
            type="range"
            min={0}
            max={safeDuration}
            step={0.1}
            value={safeTime}
            disabled={safeDuration <= 0}
            aria-label="Seek"
            className="goblin-range h-4 min-w-48 flex-1 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
            style={{ "--goblin-range": `${percentage}%` } as CSSProperties}
            onChange={(event) => onSeek(Number(event.target.value))}
        />
    );
};

const VolumeControl = ({
    volume,
    muted,
    onVolumeChange,
    onToggleMute,
}: {
    volume: number;
    muted: boolean;
    onVolumeChange: (value: number) => void;
    onToggleMute: () => void;
}) => {
    const safeVolume = Math.max(0, Math.min(volume, 130));
    const percentage = (safeVolume / 130) * 100;

    return (
        <div className="flex items-center gap-2">
            <IconButton
                label={muted ? "Unmute" : "Mute"}
                icon={muted || safeVolume === 0 ? "volume_off" : safeVolume < 45 ? "volume_down" : "volume_up"}
                onClick={onToggleMute}
            />
            <input
                type="range"
                min={0}
                max={130}
                step={1}
                value={Math.round(safeVolume)}
                aria-label="Volume"
                className="goblin-range h-4 w-24 cursor-pointer"
                style={{ "--goblin-range": `${percentage}%` } as CSSProperties}
                onChange={(event) => onVolumeChange(Number(event.target.value))}
            />
        </div>
    );
};

const StatusIndicators = ({
    trackIndicator,
    playlistIndicator,
    cacheStatus,
    onOpenTracks,
    onOpenQueue,
    onOpenAudio,
    onOpenStyle,
}: {
    trackIndicator: string;
    playlistIndicator: string;
    cacheStatus: string;
    onOpenTracks: () => void;
    onOpenQueue: () => void;
    onOpenAudio: () => void;
    onOpenStyle: () => void;
}) => (
    <div className="flex items-center gap-2 text-xs font-semibold text-[#A8B0AA]">
        <button
            type="button"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] px-2.5 transition hover:border-[#5CFF2E]/40 hover:text-[#F3F5F4]"
            onClick={onOpenTracks}
            title="Subtitle tracks"
        >
            <span className="material-symbols-outlined text-[17px]">subtitles</span>
            {trackIndicator}
        </button>
        <button
            type="button"
            className="hidden h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] px-2.5 transition hover:border-[#5CFF2E]/40 hover:text-[#F3F5F4] sm:inline-flex"
            onClick={onOpenAudio}
            title="Audio tracks"
        >
            <span className="material-symbols-outlined text-[17px]">graphic_eq</span>
        </button>
        <button
            type="button"
            className="hidden h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] px-2.5 transition hover:border-[#5CFF2E]/40 hover:text-[#F3F5F4] sm:inline-flex"
            onClick={onOpenStyle}
            title="Subtitle style"
        >
            <span className="material-symbols-outlined text-[17px]">format_color_text</span>
        </button>
        <button
            type="button"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] px-2.5 transition hover:border-[#5CFF2E]/40 hover:text-[#F3F5F4]"
            onClick={onOpenQueue}
            title="Queue"
        >
            <span className="material-symbols-outlined text-[17px]">playlist_play</span>
            {playlistIndicator}
        </button>
        <span className="hidden h-8 items-center rounded-lg border border-white/[0.08] px-2.5 sm:inline-flex">
            <span className="mr-1.5 h-1.5 w-1.5 rounded-full" style={{ backgroundColor: accent }} />
            Cache: {cacheStatus}
        </span>
    </div>
);

const IconButton = ({
    label,
    icon,
    onClick,
    variant = "default",
}: {
    label: string;
    icon: string;
    onClick: () => void;
    variant?: "default" | "primary" | "window" | "close";
}) => {
    const className = {
        default: "h-9 w-9 rounded-xl border border-white/[0.08] bg-white/[0.04] text-[#F3F5F4] hover:border-[#5CFF2E]/45 hover:bg-white/[0.08]",
        primary: "h-10 w-10 rounded-2xl bg-[#5CFF2E] text-[#050707] shadow-[0_0_24px_rgba(92,255,46,0.25)] hover:bg-[#78FF4A]",
        window: "h-8 w-9 rounded-lg text-[#A8B0AA] hover:bg-white/[0.07] hover:text-[#F3F5F4]",
        close: "h-8 w-9 rounded-lg text-[#5CFF2E] hover:bg-[#5CFF2E]/14 hover:text-[#78FF4A]",
    }[variant];

    return (
        <button
            type="button"
            aria-label={label}
            title={label}
            onClick={onClick}
            className={`inline-flex shrink-0 items-center justify-center transition ${className}`}
        >
            <span className="material-symbols-outlined text-[20px]" style={{ fontVariationSettings: "'FILL' 1" }}>
                {icon}
            </span>
        </button>
    );
};

export const goblinPlayerRangeStyles = `
    .goblin-range {
        appearance: none;
        background: transparent;
    }
    .goblin-range::-webkit-slider-runnable-track {
        height: 6px;
        border-radius: 999px;
        background: linear-gradient(90deg, #5CFF2E 0%, #5CFF2E var(--goblin-range), rgba(255,255,255,0.16) var(--goblin-range), rgba(255,255,255,0.16) 100%);
    }
    .goblin-range::-webkit-slider-thumb {
        appearance: none;
        width: 14px;
        height: 14px;
        margin-top: -4px;
        border-radius: 999px;
        border: 2px solid #050707;
        background: #5CFF2E;
        box-shadow: 0 0 0 3px rgba(92,255,46,0.18), 0 0 18px rgba(92,255,46,0.45);
    }
    .goblin-range::-moz-range-track {
        height: 6px;
        border-radius: 999px;
        background: rgba(255,255,255,0.16);
    }
    .goblin-range::-moz-range-progress {
        height: 6px;
        border-radius: 999px;
        background: #5CFF2E;
    }
    .goblin-range::-moz-range-thumb {
        width: 14px;
        height: 14px;
        border-radius: 999px;
        border: 2px solid #050707;
        background: #5CFF2E;
        box-shadow: 0 0 0 3px rgba(92,255,46,0.18), 0 0 18px rgba(92,255,46,0.45);
    }
`;
