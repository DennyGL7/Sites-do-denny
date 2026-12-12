import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "barbearia-matheus-correia",
    compatibilityDate: "2026-12-08",
    workersDev: true,
    observability: {
      enabled: true,
      logs: {
        enabled: true,
        headSamplingRate: 1,
      },
      traces: {
        enabled: true,
        headSamplingRate: 0.01,
      },
    },
  },
});
