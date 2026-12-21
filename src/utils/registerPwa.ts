const isCacheableAppAsset = (value: string, origin: string): boolean => {
  try {
    const url = new URL(value, origin);
    return (
      url.origin === origin &&
      !url.pathname.startsWith("/api/") &&
      (url.pathname.startsWith("/_expo/") ||
        url.pathname.startsWith("/icons/") ||
        /\.(?:js|css|woff2?|ttf|svg|png|jpe?g|webp)$/i.test(url.pathname))
    );
  } catch {
    return false;
  }
};

export const registerPwa = async (): Promise<void> => {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;

  try {
    const registration = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;

    const worker = navigator.serviceWorker.controller ?? registration.active;
    if (!worker) return;

    const urls = performance
      .getEntriesByType("resource")
      .map((entry) => entry.name)
      .filter((url) => isCacheableAppAsset(url, window.location.origin));

    worker.postMessage({ type: "CACHE_APP_ASSETS", urls });
  } catch (error) {
    console.warn("PWA service worker registration failed:", error);
  }
};
