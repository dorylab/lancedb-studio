import type { NextConfig } from 'next';

const config: NextConfig = {
    output: 'export',
    turbopack: { root: __dirname },
    trailingSlash: true,
    images: { unoptimized: true },
    devIndicators: false,
};

export default config;
