import { defineConfig } from "cf/config";

export default defineConfig({
  accountId: "5a7734f74e36c21f251fc65f337534d8",
  worker: {
    name: "ct-protocol-compare",
    compatibilityDate: "2026-11-19",
    domains: ["ct.digitalhm.uk"],
  },
});
