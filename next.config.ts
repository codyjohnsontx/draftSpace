import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  allowedDevOrigins: ["127.0.0.1"],
  // Off on purpose: with it on, `next dev` appends an upgrade-reminder block
  // to the tracked AGENTS.md and an agent-run `next build` stops once on a new
  // advisory. Upgrades stay a reviewed change, not a prompt to an agent.
  experimental: { agentUpgrade: false },
};

export default nextConfig;
