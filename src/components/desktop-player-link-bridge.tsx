"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { getCurrent, isRegistered, onOpenUrl, register } from "@tauri-apps/plugin-deep-link";
import { openStandaloneDesktopPlayer, isDesktopShell } from "@/lib/desktop-player";
import { deserializePlayerPayload } from "@player/query";
import { goblinPlayerProtocol } from "@/lib/playback-preferences-schema";

const takeDeepLinkPayload = (urlValue: string) => {
    try {
        const parsed = new URL(urlValue);
        const target = parsed.hostname || parsed.pathname.replace(/^\/+/, "");
        const supportedProtocols = new Set([`${goblinPlayerProtocol}:`]);
        if (!supportedProtocols.has(parsed.protocol) || target !== "player") {
            return null;
        }

        return parsed.searchParams.get("payload");
    } catch {
        return null;
    }
};

export function DesktopPlayerLinkBridge() {
    const pathname = usePathname();

    useEffect(() => {
        if (!isDesktopShell() || pathname === "/player") {
            return;
        }

        console.info("[native-player] deep-link bridge active", { pathname });

        void isRegistered(goblinPlayerProtocol)
            .then(async (registered) => {
                console.info("[native-player] deep-link registration state", {
                    pathname,
                    registered,
                });

                if (!registered) {
                    await register(goblinPlayerProtocol);
                    console.info("[native-player] deep-link protocol registered", {
                        pathname,
                    });
                }
            })
            .catch((error) => {
                console.warn("[native-player] deep-link registration check failed", error);
            });

        const handleUrls = async (urls: string[] | null | undefined) => {
            console.info("[native-player] deep-link URLs received", {
                pathname,
                urlCount: urls?.length || 0,
                urls: urls || [],
            });

            const lastPayload = (urls || [])
                .map(takeDeepLinkPayload)
                .filter((value): value is string => Boolean(value))
                .at(-1);

            if (!lastPayload) {
                console.info("[native-player] deep-link payload missing");
                return;
            }

            const payload = deserializePlayerPayload(lastPayload);
            if (!payload.playbackUrl) {
                console.warn("Ignoring standalone-player deep link without a direct playback URL.");
                return;
            }

            console.info("[native-player] deep-link launching standalone player", {
                type: payload.type,
                id: payload.id,
                sourceKind: payload.sourceKind,
                playbackUrl: payload.playbackUrl,
            });
            await openStandaloneDesktopPlayer(payload);
        };

        void getCurrent().then(handleUrls).catch(() => undefined);

        let unlisten: (() => void) | undefined;

        void onOpenUrl((urls) => {
            console.info("[native-player] onOpenUrl fired", {
                pathname,
                urlCount: urls.length,
            });
            void handleUrls(urls);
        }).then((dispose) => {
            unlisten = dispose;
        }).catch(() => undefined);

        return () => {
            unlisten?.();
        };
    }, [pathname]);

    return null;
}
