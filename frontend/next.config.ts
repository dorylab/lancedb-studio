import type { NextConfig } from 'next';
import manifest from '../dory.manifest.json';

const version = process.env.STUDIO_VERSION || manifest.version;
const config: NextConfig = {
    output: 'export',
    basePath: process.platform === 'linux' ? `/dory-app/${manifest.id}/${version}` : '',
    turbopack: { root: __dirname },
    trailingSlash: true,
    images: { unoptimized: true },
    devIndicators: false,
};

export default config;
