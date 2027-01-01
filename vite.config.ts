import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

function rawPinePlugin(): Plugin {
  return {
    name: 'omega-raw-pine-loader',
    enforce: 'pre',
    load(id) {
      const cleanId = id.split('?')[0];
      if (!cleanId.endsWith('.pine') || id.includes('?raw')) return null;
      const source = fs.readFileSync(cleanId, 'utf8');
      return `export default ${JSON.stringify(source)};`;
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [rawPinePlugin(), react(), tailwindcss()],
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'lucide-react',
        'lightweight-charts',
        'recharts',
        'qrcode',
        'motion/react',
        'firebase/app',
        'firebase/auth',
      ],
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return;
            if (
              id.includes('/node_modules/react/') ||
              id.includes('/node_modules/react-dom/') ||
              id.includes('/node_modules/scheduler/') ||
              id.includes('/node_modules/use-sync-external-store/')
            ) {
              return 'vendor-react';
            }
            if (id.includes('/node_modules/lightweight-charts/') || id.includes('/node_modules/recharts/')) {
              return 'vendor-charts';
            }
            if (id.includes('/node_modules/motion/') || id.includes('/node_modules/framer-motion/')) {
              return 'vendor-motion';
            }
            if (id.includes('/node_modules/lucide-react/')) {
              return 'vendor-icons';
            }
            if (id.includes('/node_modules/firebase/') || id.includes('/node_modules/@firebase/')) {
              return 'vendor-firebase';
            }
          },
        },
      },
    },
    server: {
      // Allow the sandbox preview proxy host (e.g. <port>-<id>.e2b.app).
      allowedHosts: true,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {
        // The server saves its state in these files. Without this every save reloads the open page.
        ignored: ['**/.omega_*', `${path.resolve(__dirname, 'data')}/**`],
      },
    },
  };
});
