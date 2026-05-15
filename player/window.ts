"use client";

import { invoke } from "@tauri-apps/api/core";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { buildPlayerUrl } from "@player/query";
import type { PlayerLaunchPayload } from "@player/types";

const PLAYER_WINDOW_LABEL = "goblin-player";
export const playerOpenEvent = "goblin://player-open";
let pendingPlayerWindowPromise: Promise<WebviewWindow> | null = null;

const focusPlayerWindow = async (window: WebviewWindow) => {
    await window.show().catch(() => undefined);
    await window.setFocus().catch(() => undefined);
    return window;
};

const reuseExistingPlayerWindow = async (payload: PlayerLaunchPayload) => {
    const existing = await WebviewWindow.getByLabel(PLAYER_WINDOW_LABEL);
    if (!existing) {
        return null;
    }

    await existing.emit(playerOpenEvent, payload).catch(() => undefined);
    return focusPlayerWindow(existing);
};

export const openStandalonePlayerWindow = async (payload: PlayerLaunchPayload) => {
    if (!payload.playbackUrl) {
        throw new Error("Standalone player requires a direct playbackUrl.");
    }

    if (typeof window !== "undefined" && window.__TAURI_INTERNALS__) {
        const absolutePlayerUrl = new URL(buildPlayerUrl(payload), window.location.origin).toString();
        await invoke("open_player_window", {
            url: absolutePlayerUrl,
        });
        return null;
    }

    const existing = await reuseExistingPlayerWindow(payload);
    if (existing) {
        return existing;
    }

    if (pendingPlayerWindowPromise) {
        const creatingWindow = await pendingPlayerWindowPromise.catch(() => null);
        if (creatingWindow) {
            await creatingWindow.emit(playerOpenEvent, payload).catch(() => undefined);
            return focusPlayerWindow(creatingWindow);
        }

        pendingPlayerWindowPromise = null;
    }

    const playerWindowPromise = new Promise<WebviewWindow>((resolve, reject) => {
        const playerWindowOptions = {
            title: "Goblin Player",
            url: buildPlayerUrl(payload),
            width: 1680,
            height: 980,
            minWidth: 1100,
            minHeight: 700,
            center: true,
            focus: true,
            transparent: true,
            backgroundColor: { red: 0, green: 0, blue: 0, alpha: 0 },
            maximized: true,
            skipTaskbar: false,
            // Tauri supports this on Windows even though the installed typings may lag behind.
            windowClassname: "GoblinPlayerWindow",
        } as const;

        const playerWindow = new WebviewWindow(PLAYER_WINDOW_LABEL, {
            ...playerWindowOptions,
        });

        void playerWindow.once("tauri://created", () => resolve(playerWindow));
        void playerWindow.once("tauri://error", (event) => reject(event.payload));
    });

    pendingPlayerWindowPromise = playerWindowPromise;

    try {
        const createdWindow = await playerWindowPromise;
        await createdWindow.setBackgroundColor({ red: 0, green: 0, blue: 0, alpha: 0 }).catch(() => undefined);
        await createdWindow.setIcon("icons/goblinicon.ico").catch(() => undefined);
        return focusPlayerWindow(createdWindow);
    } catch (error) {
        if (typeof window !== "undefined") {
            const absolutePlayerUrl = new URL(buildPlayerUrl(payload), window.location.origin).toString();

            try {
                await invoke("open_player_window", {
                    url: absolutePlayerUrl,
                });
                return null;
            } catch {
                // Fall back to the original error/recovery path below.
            }
        }

        const recoveredWindow = await reuseExistingPlayerWindow(payload);
        if (recoveredWindow) {
            return recoveredWindow;
        }

        throw error;
    } finally {
        if (pendingPlayerWindowPromise === playerWindowPromise) {
            pendingPlayerWindowPromise = null;
        }
    }
};
