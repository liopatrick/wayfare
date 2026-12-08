/** @type {import('next').NextConfig} */
const nextConfig = {
  // Fully static output: all data lives in the browser, so there is nothing to render on a server.
  // This also lets the service worker precache every page and asset, and hosts on any static CDN.
  output: "export",
  transpilePackages: ["@wayfare/core"],
};
export default nextConfig;
