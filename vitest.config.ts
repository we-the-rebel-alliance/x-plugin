// The one test runner: Node 24 runs vitest, which reads the TypeScript sources and tests as they are.
//
// The suites run one file at a time: the pack and host tests share the checkout's committed bundle, and the package
// test rebuilds it, so two files running at once would race over dist/.
import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
})
