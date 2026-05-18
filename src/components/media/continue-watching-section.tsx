"use client";

import type { WheelEvent } from "react";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import { usePlaybackProgress, type PlaybackProgressEntry } from "@/hooks/use-playback-progress";
import { MediaRowScrollStyles } from "./media-row-scroll-styles";

type ContinueWatchingSectionProps = {
  page: "home" | "movies" | "tv";
  title: string;
};

const typeMatchesPage = (entry: PlaybackProgressEntry, page: ContinueWatchingSectionProps["page"]) => {
  if (page === "home") return entry.type === "movie" || entry.type === "series" || entry.type === "tv";
  if (page === "movies") return entry.type === "movie";
  return entry.type === "series" || entry.type === "tv";
};

const progressPercent = (entry: PlaybackProgressEntry) => {
  if (!entry.duration || entry.duration <= 0) return 0;
  return Math.max(2, Math.min(98, (entry.time / entry.duration) * 100));
};

const subtitleForEntry = (entry: PlaybackProgressEntry) => {
  if (entry.episodeTitle) return entry.episodeTitle;
  if (entry.season && entry.episode) return `S${entry.season} E${entry.episode}`;
  return entry.type === "movie" ? "Movie" : "TV Show";
};

const actionLabelForEntry = (entry: PlaybackProgressEntry) =>
  entry.playbackUrl ? "Resume" : "Continue";

const scrollContainerByWheel = (container: HTMLDivElement, event: WheelEvent<HTMLDivElement>) => {
  const isIntentionalHorizontalScroll = event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY);
  if (!isIntentionalHorizontalScroll) return;

  const horizontalDelta = event.shiftKey && Math.abs(event.deltaY) > Math.abs(event.deltaX)
    ? event.deltaY
    : event.deltaX;

  const maxScrollLeft = container.scrollWidth - container.clientWidth;
  if (horizontalDelta === 0 || maxScrollLeft <= 0) return;

  const nextScrollLeft = Math.max(0, Math.min(maxScrollLeft, container.scrollLeft + horizontalDelta));
  if (nextScrollLeft === container.scrollLeft) return;

  event.preventDefault();
  container.scrollLeft = nextScrollLeft;
};

const scrollRowWithWheel = (event: WheelEvent<HTMLDivElement>) => {
  scrollContainerByWheel(event.currentTarget, event);
};

export function ContinueWatchingSection({ page, title }: ContinueWatchingSectionProps) {
  const { entries, isLoaded } = usePlaybackProgress();
  const visibleEntries = entries.filter((entry) => typeMatchesPage(entry, page)).slice(0, 20);

  if (!isLoaded || visibleEntries.length === 0) return null;

  return (
    <section className="mb-12 flex flex-col gap-1">
      <MediaRowScrollStyles />
      <div className="flex items-center justify-between px-12">
        <h2 className="text-headline-md font-semibold tracking-tight text-white" style={{ fontFamily: "var(--theme-font-title)" }}>
          {title}
        </h2>
      </div>
      <div className="relative overflow-visible [mask-image:linear-gradient(to_right,black_85%,transparent)] -mb-10">
        <div onWheel={scrollRowWithWheel} className="media-row-scroll flex gap-5 overflow-x-auto overflow-y-hidden px-12 pt-9 pb-12 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden [&::-webkit-scrollbar]:h-0 [&::-webkit-scrollbar]:w-0">
          <AnimatePresence initial={false}>
            {visibleEntries.map((entry, index) => (
              <motion.div
                key={entry.itemKey}
                initial={{ opacity: 0, x: 20, scale: 0.96 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                transition={{ duration: 0.35, delay: index < 8 ? index * 0.04 : 0 }}
                className="first:pl-2"
              >
                <Link href={`/detail/${entry.type}/${encodeURIComponent(entry.id)}`} className="group block w-[160px] shrink-0 md:w-[200px]">
                  <div className="relative aspect-[2/3] w-full overflow-hidden rounded-xl border border-white/10 bg-surface-container-low transition-all duration-500 group-hover:border-white/60">
                    {entry.poster ? (
                      <img src={entry.poster} alt={entry.title} loading="lazy" className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-110" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-surface-variant">
                        <span className="material-symbols-outlined text-4xl text-white/20">movie</span>
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/30 to-transparent" />
                    <div className="absolute inset-x-3 bottom-3">
                      <div className="mb-2 flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-white/80">
                        <span className="material-symbols-outlined text-[15px]" style={{ fontVariationSettings: "'FILL' 1" }}>play_circle</span>
                        {actionLabelForEntry(entry)}
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-white/20">
                        <div className="h-full rounded-full bg-emerald-300" style={{ width: `${progressPercent(entry)}%` }} />
                      </div>
                    </div>
                  </div>
                  <div className="mt-3 px-1">
                    <h3 className="truncate text-body-md font-bold text-white/90 transition-colors group-hover:text-white" style={{ fontFamily: "var(--theme-font-title)" }}>
                      {entry.title}
                    </h3>
                    <p className="mt-0.5 truncate text-label-sm text-white/40">{subtitleForEntry(entry)}</p>
                  </div>
                </Link>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}
