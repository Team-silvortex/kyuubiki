import { PHASE_DEVELOPMENT_SERVER } from "next/constants.js";
import { candidateVersion, developmentVersion } from "./lab-candidate-build.mjs";

/** @type {import('next').NextConfig} */
const nextConfig = (phase) => ({
  output: "export",
  ...(process.env.npm_lifecycle_event === "build:lab-rc1" ? {
    distDir: "out-lab-rc1",
    env: { NEXT_PUBLIC_KYUUBIKI_LAB_VERSION: candidateVersion() },
  } : phase === PHASE_DEVELOPMENT_SERVER ? {
    // The Next.js badge covers bottom-left Workbench controls in isolated browser tests.
    ...(process.env.KYUUBIKI_ISOLATED_UI_TEST === "1" ? { devIndicators: false } : {}),
    env: { NEXT_PUBLIC_KYUUBIKI_DEV_DISPLAY_VERSION: developmentVersion() },
  } : {}),
  allowedDevOrigins: ["127.0.0.1"],
  eslint: {
    // TypeScript and repository-specific guards run independently in CI.
    ignoreDuringBuilds: true,
  },
});

export default nextConfig;
