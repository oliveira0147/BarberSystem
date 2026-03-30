"use client";

import Script from "next/script";
import { useCallback, useEffect, useState } from "react";

declare global {
  interface Window {
    SwaggerUIBundle?: (config: Record<string, unknown>) => unknown;
    ui?: unknown;
  }
}

export default function DocsPage() {
  const [ready, setReady] = useState(false);

  const init = useCallback(() => {
    if (!window.SwaggerUIBundle) return;
    window.ui = window.SwaggerUIBundle({
      url: "/api/openapi",
      dom_id: "#swagger-ui",
    });
  }, []);

  useEffect(() => {
    if (!ready) return;
    init();
  }, [ready, init]);

  return (
    <div style={{ flex: 1 }}>
      <style
        dangerouslySetInnerHTML={{
          __html: `
            html { --background: #ffffff; --foreground: #000000; }
            body { background: #ffffff !important; color: #000000 !important; }
            .swagger-ui, .swagger-ui .wrapper { background: #ffffff !important; color: #000000 !important; }
            .swagger-ui .topbar { background: #ffffff !important; border-bottom: 1px solid #e5e7eb; }
            .swagger-ui .opblock { background: #ffffff; }
          `,
        }}
      />
      <link
        rel="stylesheet"
        href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css"
      />
      <div id="swagger-ui" />
      <Script
        src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"
        strategy="afterInteractive"
        onLoad={() => setReady(true)}
        crossOrigin="anonymous"
      />
    </div>
  );
}
