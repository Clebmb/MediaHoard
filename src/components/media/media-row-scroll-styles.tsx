"use client";

export function MediaRowScrollStyles() {
  return (
    <style>
      {`
        .media-row-scroll {
          overflow-y: hidden !important;
          scrollbar-width: none !important;
          -ms-overflow-style: none !important;
        }

        .media-row-scroll::-webkit-scrollbar {
          width: 0 !important;
          height: 0 !important;
          display: none !important;
          background: transparent !important;
        }
      `}
    </style>
  );
}
