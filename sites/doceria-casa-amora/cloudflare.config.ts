export default {
  name: "doceria-casa-amora",
  compatibilityDate: "2026-12-18",
  assets: {
    directory: ".",
  },
  workersDev: true,
  observability: {
    enabled: true,
    logs: {
      enabled: true,
    },
    traces: {
      enabled: true,
    },
  },
};
