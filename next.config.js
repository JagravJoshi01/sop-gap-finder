/** @type {import('next').NextConfig} */
const nextConfig = {
  // These run on the server only and should not be bundled.
  serverExternalPackages: ['pg', 'xlsx', 'dotenv', '@slack/web-api', '@slack/bolt'],
  // Use this folder as the project root (there is another package-lock.json higher up).
  turbopack: { root: __dirname },
  // Stop the dev server writing AGENTS.md and upgrade notes into the project.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

module.exports = nextConfig;
