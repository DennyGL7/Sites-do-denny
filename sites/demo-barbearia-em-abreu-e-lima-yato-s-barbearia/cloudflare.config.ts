import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "demo-barbearia-em-abreu-e-lima-yato-s-barbearia",
    compatibilityDate: "2026-12-09",
    workersDev: true,
    observability: {
      enabled: true,
      logs: { enabled: true, headSamplingRate: 1 },
      traces: { enabled: true, headSamplingRate: 0.01 },
    },
  },
});
