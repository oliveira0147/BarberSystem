"use client";

import { useEffect } from "react";

export function PwaRegister() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    const isProd = process.env.NODE_ENV === "production";
    if (!isProd) {
      Promise.all([
        navigator.serviceWorker.getRegistrations().then((regs) => Promise.all(regs.map((r) => r.unregister()))),
        caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))),
      ]).catch(() => {});
      return;
    }

    navigator.serviceWorker
      .register("/sw.js?v=2")
      .then((reg) => reg.update().catch(() => {}))
      .catch(() => {});
  }, []);

  return null;
}
