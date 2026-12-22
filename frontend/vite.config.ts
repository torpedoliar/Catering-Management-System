import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const BUILD_ID = process.env.BUILD_ID || new Date().toISOString()

function emitBuildMeta(): Plugin {
    return {
        name: 'emit-build-meta',
        generateBundle() {
            this.emitFile({
                type: 'asset',
                fileName: 'build-meta.json',
                source: JSON.stringify({ buildId: BUILD_ID }),
            })
        },
    }
}

export default defineConfig({
    plugins: [react(), emitBuildMeta()],
    define: {
        __BUILD_ID__: JSON.stringify(BUILD_ID),
    },
    server: {
        host: '0.0.0.0',
        port: 3011,
        allowedHosts: true,
        watch: {
            usePolling: true,
        },
    },
    build: {
        rollupOptions: {
            output: {
                manualChunks: {
                    // Core React vendor chunk
                    vendor: ['react', 'react-dom', 'react-router-dom'],
                    // UI libraries
                    ui: ['lucide-react', 'react-hot-toast'],
                    // Utility libraries
                    utils: ['date-fns', 'axios', 'jsbarcode'],
                },
            },
        },
        // Enable minification
        minify: 'esbuild',
        // Smaller chunks warning threshold
        chunkSizeWarningLimit: 500,
    },
})

