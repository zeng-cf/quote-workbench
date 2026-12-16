import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: __dirname,
  serverExternalPackages: ["pdfjs-dist"],
  outputFileTracingIncludes: { "/api/quote/upload": ["./node_modules/pdfjs-dist/package.json", "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs", "./node_modules/pdfjs-dist/standard_fonts/**/*", "./node_modules/pdfjs-dist/cmaps/**/*"] },
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: false,
};
export default config;
