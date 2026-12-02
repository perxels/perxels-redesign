/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The Sales CRM's sections live under /sales/*; the bare path opens the overview.
  async redirects() {
    return [{ source: '/sales', destination: '/sales/overview', permanent: false }]
  },
  // Default list minus '.json': with shadcn's components.json at the root, the site's
  // 115 `from '../components'` imports resolved to that file instead of
  // components/index.ts. JSON imports must now spell out '.json'.
  turbopack: {
    resolveExtensions: ['.tsx', '.ts', '.jsx', '.js', '.mjs'],
  },
  // swcMinify: false,
  images: {
    // remotePatterns: ['firebasestorage.googleapis.com']
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'firebasestorage.googleapis.com',
        port: '',
        pathname: '/v0/b/perxels-d6cf4.appspot.com/**',
      },
    ],
  },
}

module.exports = nextConfig
