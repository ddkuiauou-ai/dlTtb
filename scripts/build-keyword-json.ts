import "dotenv/config";
import { timelineCard } from "../lib/timeline-card";
import fs from "fs";
import path from "path";
import { getPostsByKeyword, getTopKeywords } from "../lib/queries";
import { Range, ALL_RANGES } from "../lib/types";
import { keywordJsonBase, keywordSlug } from "../lib/keyword-path";

const PAGE_SIZE = Number(process.env.PAGE_SIZE ?? 20);
const TOP_N_KEYWORDS = 50;

function atomicWriteJson(filepath: string, data: unknown) {
  const tmp = `${filepath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, filepath);
}

const requestedRange = process.argv[2] as Range | undefined;
// The public keyword feed uses the weekly edition.
const rangesToBuild = requestedRange ? [requestedRange] : (['1w'] as Range[]);

if (requestedRange && !ALL_RANGES.includes(requestedRange)) {
  console.error(`Invalid time range: ${requestedRange}`);
  console.log(`Available ranges are: ${ALL_RANGES.join(", ")}`);
  process.exit(1);
}

async function buildKeyword(keyword: string, range: Range) {
  const slug = keywordSlug(keyword);
  const outDir = path.join(process.cwd(), "public/data/keywords", slug, "v1", range);
  // 디렉터리를 삭제하고 다시 생성하여 오래된 파일을 정리합니다.
  if (fs.existsSync(outDir)) {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
  fs.mkdirSync(outDir, { recursive: true });

  console.log(`Building keyword '${keyword}' pages for range: ${range}...`);

  let page = 1;
  let hasMore = true;
  let totalPosts = 0;

  while (hasMore) {
    console.log(`  - Fetching page ${page} for keyword '${keyword}' range ${range}...`);
    const posts = await getPostsByKeyword(keyword, {
      page,
      pageSize: PAGE_SIZE,
      range,
    });

    if (posts.length > 0) {
      const filePath = path.join(outDir, `page-${page}.json`);
      atomicWriteJson(filePath, {
        page,
        pageSize: PAGE_SIZE,
        keyword,
        range,
        posts: posts.map(timelineCard),
      });
      console.log(`Wrote ${filePath}`);
      totalPosts += posts.length;
      page++;
    } else {
      hasMore = false;
    }
  }

  atomicWriteJson(path.join(outDir, "manifest.json"), {
    generatedAt: new Date().toISOString(),
    pageSize: PAGE_SIZE,
    baseDir: keywordJsonBase(keyword, range),
    pages: page - 1,
    lastPage: page - 1,
    totalPosts,
    keyword,
    range,
  });
  console.log(`Wrote manifest for keyword '${keyword}' range: ${range}`);
}

async function main() {
  console.log(`Fetching top ${TOP_N_KEYWORDS} keywords...`);
  const keywords = await getTopKeywords(TOP_N_KEYWORDS);
  console.log(`Found ${keywords.length} keywords to process.`);

  const manifest = {
    keywords: keywords.map(k => k.keyword),
    slugMap: Object.fromEntries(keywords.map(({ keyword }) => [keyword, keywordSlug(keyword)])),
  };

  for (const { keyword } of keywords) {
    console.log(
      `Starting build for keyword '${keyword}', ranges: ${rangesToBuild.join(", ")}`
    );
    for (const range of rangesToBuild) {
      await buildKeyword(keyword, range);
    }
  }

  const manifestDir = path.join(process.cwd(), "public/data/keywords");
  if (!fs.existsSync(manifestDir)) {
    fs.mkdirSync(manifestDir, { recursive: true });
  }
  const manifestPath = path.join(manifestDir, "manifest.json");
  atomicWriteJson(manifestPath, manifest);
  console.log(`Wrote global keyword manifest to ${manifestPath}`);

  console.log("Finished building all keyword pages.");
}

main().catch((e) => {
  console.error("키워드 생성 실패", e?.cause?.code ?? e?.code ?? e?.name);
  process.exit(1);
});
