/**
 * 홈 최신 목록의 24h/fresh 후보를 2페이지부터 생성한다.
 * 첫 목록과 같은 hydratePosts를 사용하고, 실제 첫 목록·상단과의 중복은 클라이언트가 제거한다.
 */

import "dotenv/config";

import fs from "fs";
import path from "path";
import { db } from "../lib/db";
import { hydratePosts } from "../lib/queries";
import { timelineCard } from "../lib/timeline-card";
import { sql } from "drizzle-orm";
import { createHomeFeedManifest, createHomeFeedStagingDirectory, publishHomeFeedGeneration } from "./utils/home-feed-generation";

// ===== 설정 =====
const PAGE_SIZE = Number(process.env.PAGE_SIZE ?? 20);
const MAX_PAGES = Number(process.env.MAX_PAGES ?? 50);
const RANGE = (process.env.RANGE ?? "24h").toString();
const SECTION = (process.env.SECTION ?? "fresh").toString();
const OUT_DIR = path.join(process.cwd(), "public", "data", "home", "v1", RANGE, SECTION);

const WINDOW_MINUTES = 24 * 60;
const UNTIL = new Date();
const SINCE = new Date(UNTIL.getTime() - WINDOW_MINUTES * 60_000);

function atomicWriteJson(filepath: string, data: unknown) {
  const tmp = `${filepath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, filepath);
}

// Same deterministic chronological order as the home seed.
async function fetchFreshPage(offset: number) {
  const result = await db.execute<{ id: string }>(sql`
    SELECT p.id
    FROM posts p
    WHERE NOT p.is_deleted
      AND p.timestamp BETWEEN ${SINCE.toISOString()}::timestamptz AND ${UNTIL.toISOString()}::timestamptz
    ORDER BY p.timestamp DESC, p.id ASC
    LIMIT ${PAGE_SIZE} OFFSET ${offset}
  `);
  return result.rows.map(row => row.id);
}

// ===== 빌드 로직 =====
async function buildGlobalPages(excludeIds: Set<string>, outputDirectory: string, generatedAt: string) {
  let page = 2;
  let offset = 0;

  while (page <= MAX_PAGES) {
    const ids = await fetchFreshPage(offset);
    if (ids.length === 0) break;
    offset += PAGE_SIZE;

    const filtered = await hydratePosts(ids.filter(id => !excludeIds.has(id)));
    if (filtered.length === 0) continue;
    const payload = { page, pageSize: PAGE_SIZE, range: RANGE, section: SECTION, generatedAt, posts: filtered.map(timelineCard) };
    atomicWriteJson(path.join(outputDirectory, `page-${page}.json`), payload);
    filtered.forEach(post => excludeIds.add(post.id));
    page += 1;
  }
  return page - 1;
}

async function main() {
  if (RANGE !== "24h" || SECTION !== "fresh") {
    console.log(`홈 후속 목록 생성 대상에서 ${RANGE}/${SECTION} 건너뜀`);
    return;
  }

  if (!Number.isInteger(PAGE_SIZE) || PAGE_SIZE < 1 || !Number.isInteger(MAX_PAGES) || MAX_PAGES < 1) {
    throw new Error("PAGE_SIZE and MAX_PAGES must be positive integers");
  }
  // Track only IDs written during this generation.
  const exclude = new Set<string>();
  const generatedAt = new Date().toISOString();
  const stagingDirectory = createHomeFeedStagingDirectory(OUT_DIR);
  try {
    const lastPage = await buildGlobalPages(exclude, stagingDirectory, generatedAt);
    atomicWriteJson(path.join(stagingDirectory, "manifest.json"), {
      ...createHomeFeedManifest({ generatedAt, pageSize: PAGE_SIZE, maxPages: MAX_PAGES, lastPage, range: RANGE, section: SECTION }),
      mode: SECTION,
      windowMinutes: WINDOW_MINUTES,
      baseDir: OUT_DIR.replace(process.cwd(), ""),
      excludedFromPage1: 0,
    });
    publishHomeFeedGeneration(stagingDirectory, OUT_DIR);
  } finally {
    fs.rmSync(stagingDirectory, { recursive: true, force: true });
  }

  console.log("홈 최신 목록 후속 JSON 생성 완료");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

process.on("unhandledRejection", (reason, promise) => {
  console.error("Unhandled Rejection at:", promise, "reason:", reason);
});

process.on("uncaughtException", (err, origin) => {
  console.error("Uncaught Exception:", err, "origin:", origin);
});
