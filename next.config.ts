import type { NextConfig } from "next";

const config: NextConfig = {
  reactStrictMode: true,
  outputFileTracingExcludes: {
    "**/*": [
      "**/dev-assets/**",
      "dev-assets/**",
      "**/staging/**",
      "staging/**",
      "**/*.pdf",
    ],
  },
};

export default config;
