# Feed browser regression

Run `bun run test:browser` from the project root. The [Playwright configuration](../../playwright.config.ts) uses `FEED_TEST_BASE_URL` if supplied. Otherwise it can reuse a local server or start `pnpm dev`. Use `bun run test:browser:install` for the pinned Chromium revision or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` for an installed browser.

## Local discovery and comparison

Generate a [development edition](../../doc/discovery.md#새-서버에서-시작) and start the loopback server on port 5005. Set the environment only for each test command. Examples use POSIX shell syntax. In PowerShell set `$env:FEED_TEST_BASE_URL` and `$env:DISCOVERY_SMOKE` for that terminal instead.

```sh
FEED_TEST_BASE_URL=http://127.0.0.1:5005 DISCOVERY_SMOKE=1 bun run test:browser --grep-invert 'home-compare.spec.ts'
```

[Live edition tests](discovery.spec.ts) need enough local data for multiple pages, an issued story with several sources, a returning issue and matching search results. They check that direct links avoid detail JSON, the source dialog works, and the focused card returns within two CSS pixels at 390 and 1440 pixels. Use the synthetic tests separately when the local corpus lacks these cases.

Start `bun run compare` separately for the [local comparison](home-compare.spec.ts). It reads the saved edition used by the service. Its tests run only when the URL is exactly the one below.

```sh
FEED_TEST_BASE_URL=http://127.0.0.1:5006 bun run test:browser tests/browser/home-compare.spec.ts
```

## Coverage

- [Virtual feed](feed.spec.ts) checks visible IDs, row positions, delayed and out-of-order responses, cache isolation, generation changes and cancellation during restoration. The explicit zero-margin control intentionally reproduces missing rows with a positive offset.
- [Compact cards](home-compact.spec.ts) checks image selection, first-scroll prefetch, remounts, failures, data saving and touch. [Guest home](home-guest.spec.ts) and [category reading](category-reading.spec.ts) exercise same-tab navigation, Back, focus and reading position. Reader examples on the synthetic route test the development reader. Public lists link issued stories to their UUID and other posts to the source site.
- [Read status](read-status.spec.ts) covers cross-tab updates and modal navigation. [Mobom](mobom.spec.ts) covers keyboard, pointer and filter interactions. [Moving category](moving-category.spec.ts) opens the actual home and category routes while blocking external requests.

The development-only `/test-feed` and `/api/test-feed` routes use synthetic data. Only the fixture exposes `window.__FEED_NAV__` for tests. Playwright retains screenshots and traces on failure. The feed spec also attaches coordinates when a check fails.

For fixed rows, compare the assigned position and the independent cumulative reference within one CSS pixel. For a return through unmeasured rows, check visible IDs and the restored card's viewport position within two CSS pixels after settling. Estimated document height can change as more rows are measured.

## Measuring the actual home

Use the same feed generation, viewport, wheel speed and distance for each comparison. Include real images. Separate fresh browser profiles from warm returns. Record completed distance, page arrivals, image bytes, frame intervals above 25 ms and the longest interval for descent, rest and ascent. A short run that stopped at the end of a late page needs separate reporting.

Use tracing separately to distinguish a burst of new rows from decoding, rasterization or a failed image request. Chromium viewport emulation covers layout. Physical devices, other engines and actual signed-in sessions need separate checks. See the [verification rules](../../doc/agent-rules/verification.md) for isolation and cleanup.
