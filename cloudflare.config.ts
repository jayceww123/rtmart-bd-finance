import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  accountId: 'c910d45ddbb3147197afb612261c0920',
  worker: {
    name: 'rtmart-bd-finance',
    entrypoint: './dist/server/index.js',
    compatibilityDate: '2026-12-03',
    workersDev: true,
    observability: {
      enabled: true,
      traces: {
        enabled: true
      }
    },
    env: {
      DB: bindings.d1({
        id: '88edfc6a-4327-4397-b41d-fbb038933938',
        name: 'rtmart-bd-db'
      })
    }
  }
});
