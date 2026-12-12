import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "demo-pai-filho-barbearia-cortes",
    compatibilityDate: "2026-12-09",
    workersDev: true,
    observability: {
      enabled: true,
      logs: { enabled: true, headSamplingRate: 1 },
      traces: { enabled: true, headSamplingRate: 0.01 },
    },
  },
});
