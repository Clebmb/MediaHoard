"use client";

import { useState, useRef, useCallback } from "react";
import { useMediaHoard } from "@/providers/MediaHoardProvider";
import { CatalogSection } from "@/components/media/catalog-section";
import { ContinueWatchingSection } from "@/components/media/continue-watching-section";
import Loading from "@/app/loading";
import { motion, AnimatePresence } from "framer-motion";

export default function Home() {
  const { continueWatching, getVisibleLists, hasCatalogAddons, hasListPreferences, isLoaded } = useMediaHoard();
  const allCatalogs = getVisibleLists("home");
  
  const [visibleCount, setVisibleCount] = useState(4);
  const observerRef = useRef<IntersectionObserver | null>(null);

  const lastSectionRef = useCallback((node: HTMLDivElement | null) => {
    if (observerRef.current) observerRef.current.disconnect();

    observerRef.current = new IntersectionObserver(entries => {
      if (entries[0].isIntersecting && visibleCount < allCatalogs.length) {
        setVisibleCount(prev => Math.min(prev + 3, allCatalogs.length));
      }
    }, { threshold: 0.1 });

    if (node) observerRef.current.observe(node);
  }, [visibleCount, allCatalogs.length]);

  if (!isLoaded) return <Loading />;

  const visibleCatalogs = allCatalogs.slice(0, visibleCount);
  const hasAvailableLists = hasCatalogAddons || hasListPreferences;
  const emptyState = hasAvailableLists
    ? {
        title: "No lists available for Home",
        description: "Install an addon with catalogs or manage your lists to see content here.",
        href: "/lists",
        action: "Manage Lists",
      }
    : {
        title: "No Addons Installed",
        description: "Install an addon with catalogs, such as AIOMetadata.",
        href: "/addons",
        action: "Manage Addons",
      };

  return (
    <main className="flex-1 flex flex-col relative w-full pt-32 pb-16">
      <div className="w-full flex-1 flex flex-col">
        <div className="flex flex-col gap-12">
          {continueWatching.pages.home && (
            <ContinueWatchingSection page="home" title={continueWatching.name} />
          )}
          {allCatalogs.length === 0 && (
            <div className="mx-6 flex flex-col items-center justify-center rounded-3xl border border-white/5 bg-surface-container-lowest/50 p-12 text-center">
              <span className="material-symbols-outlined mb-4 text-6xl text-white/10">extension</span>
              <h3 className="text-headline-md text-white/80 mb-2">{emptyState.title}</h3>
              <p className="text-body-md text-white/40 mb-6">{emptyState.description}</p>
              <a href={emptyState.href} className="px-6 py-3 rounded-full bg-white text-black font-bold hover:bg-white/90 transition-all">
                {emptyState.action}
              </a>
            </div>
          )}
          <AnimatePresence mode="popLayout">
            {visibleCatalogs.map((cat, i) => (
              <motion.div 
                key={`${cat.id}-${i}`}
                initial={{ opacity: 0, y: 30 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.6, delay: i < 3 ? i * 0.1 : 0 }}
                ref={i === visibleCatalogs.length - 1 ? lastSectionRef : null}
              >
                <CatalogSection 
                  title={cat.name}
                  manifestUrl={cat.manifestUrl}
                  type={cat.type}
                  id={cat.catalogId}
                />
              </motion.div>
            ))}
          </AnimatePresence>
          
          {visibleCount < allCatalogs.length && (
            <div className="h-40 flex items-center justify-center">
              <div className="w-8 h-8 border-2 border-white/10 border-t-white/40 rounded-full animate-spin" />
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
