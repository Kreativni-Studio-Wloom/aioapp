"use client";

import { useEffect } from "react";

/**
 * iOS Safari ignores `user-scalable=no` for pinch gestures, so block them here: the app must feel
 * like a native app, not a zoomable web page. (Double-tap zoom is off via `touch-action: manipulation`.)
 */
export function NoZoom() {
  useEffect(() => {
    const stop = (e: Event) => e.preventDefault();
    const pinch = (e: TouchEvent) => {
      if (e.touches.length > 1) e.preventDefault();
    };
    document.addEventListener("gesturestart", stop, { passive: false });
    document.addEventListener("gesturechange", stop, { passive: false });
    document.addEventListener("touchmove", pinch, { passive: false });
    // trackpad pinch / ctrl + wheel in desktop browsers
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey) e.preventDefault();
    };
    document.addEventListener("wheel", wheel, { passive: false });
    return () => {
      document.removeEventListener("gesturestart", stop);
      document.removeEventListener("gesturechange", stop);
      document.removeEventListener("touchmove", pinch);
      document.removeEventListener("wheel", wheel);
    };
  }, []);
  return null;
}
