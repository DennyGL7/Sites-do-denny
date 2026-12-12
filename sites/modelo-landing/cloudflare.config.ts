import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "demo-modelo-landing",
    compatibilityDate: "2026-12-12",
    workersDev: true,
    observability: {
      enabled: true,
      logs: { enabled: true, headSamplingRate: 1 },
      traces: { enabled: true, headSamplingRate: 0.01 },
    },
  },
});
