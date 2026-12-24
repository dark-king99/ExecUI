import fs from "fs";
import path from "path";
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite' // 1. Add this import

import { PAGE_META } from './src/lib/pageMeta.js'

/** Writes index.html with the home page's title, description and link preview,
 *  plus one HTML file per other public page (privacy.html, …), which the API
 *  server serves. */
function pageMeta(siteOrigin) {
  const origin = (siteOrigin || "").trim().replace(/\/+$/, "");
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const render = (html, page) => {
    const { title, description } = PAGE_META[page];
    const tags = [
      `<title>${esc(title)}</title>`,
      `<meta name="description" content="${esc(description)}" />`,
      `<meta property="og:type" content="website" />`,
      `<meta property="og:site_name" content="ExecUI" />`,
      `<meta property="og:title" content="${esc(title)}" />`,
      `<meta property="og:description" content="${esc(description)}" />`,
      // Chat and social apps need full addresses here, so without the site's
      // own address these are left out.
      ...(origin ? [
        `<link rel="canonical" href="${origin}${page}" />`,
        `<meta property="og:url" content="${origin}${page}" />`,
        `<meta property="og:image" content="${origin}/link-preview.png" />`,
        `<meta property="og:image:type" content="image/png" />`,
        `<meta property="og:image:width" content="1200" />`,
        `<meta property="og:image:height" content="630" />`,
        `<meta property="og:image:alt" content="ExecUI logo" />`,
        `<meta name="twitter:card" content="summary_large_image" />`,
      ] : []),
    ].join("\n    ");
    return html.replace(/<title>.*?<\/title>/s, () => tags);
  };
  let outDir;
  return {
    name: "page-meta",
    apply: "build",
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir); },
    closeBundle() {
      const index = path.join(outDir, "index.html");
      if (!fs.existsSync(index)) return;   // the build itself failed
      const html = fs.readFileSync(index, "utf8");
      for (const page of Object.keys(PAGE_META)) {
        fs.writeFileSync(page === "/" ? index : path.join(outDir, `${page.slice(1)}.html`), render(html, page));
      }
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    tailwindcss(), // 2. Add this to the plugins array
    pageMeta(loadEnv(mode, __dirname, "VITE_").VITE_SITE_ORIGIN),
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src",),
    },
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:5555',
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('error', (err, _req, res) => {
            if (res.writeHead && !res.headersSent) {
              res.writeHead(503, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ message: 'Backend unavailable. Please ensure the server is running.' }));
            }
          });
        },
      },
    },
  },
}))
