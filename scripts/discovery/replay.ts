import "dotenv/config";
import { readFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { db } from "../../lib/db";
import { readCandidates } from "../../lib/discovery/candidates";
import { validateEdition, type Edition } from "../../lib/discovery/edition";
import { hour, isLight, observations } from "../../lib/discovery/rank";
import { arrangeSections, selectEdition } from "../../lib/discovery/select";
import { previewVersion } from "../../lib/home-preview";
import { attachments, openMedia } from "./media";
import { scopeSettings } from "./snapshot";

// Replay the current local edition. Classifications and cached media are
// assumed available. Only posting and observation times move with the clock.
async function replay() {
  const key = scopeSettings(true, process.env);
  const root = ".mobom/local";
  const edition: Edition = JSON.parse(await readFile(root + "/current.json", "utf8"));
  validateEdition(edition, true);
  if (key !== "latest" && key !== edition.key) throw new Error("Different preview");
  const media = await openMedia(root, 0);
  const input = await db.transaction(async tx => {
    await tx.execute(sql`SET LOCAL statement_timeout='60s'`);
    const { rows: [clock] } = await tx.execute<{ end: number; post_ids: string[] }>(sql`
      SELECT post_ids,(extract(epoch FROM window_end)*1000)::float8 AS "end"
      FROM (${previewVersion(edition.key!)}) AS version
    `);
    if (clock?.end !== edition.end) throw new Error("Missing preview");
    const corpus = await readCandidates(tx, clock, edition.end - 48 * hour);
    const items = await attachments(tx, corpus.posts.map(p => p.id));
    media.apply(corpus.posts, items);
    return corpus;
  }, { accessMode: "read only", isolationLevel: "repeatable read" });
  const { groups } = selectEdition(input);
  const seen = new Set<typeof groups[number]>();
  let prior = new Set<typeof groups[number]>();
  let total = 0, light = 0;
  const changes: number[] = [];
  for (let offset = 24; offset >= 0; offset--) {
    const end = input.end - offset * hour;
    const { feature, spread } = arrangeSections(groups, observations(input.visits, end), end).sections;
    const rows = [...feature, ...spread];
    if (offset < 24) changes.push(rows.filter(p => !prior.has(p.group)).length);
    total += rows.length;
    light += rows.filter(isLight).length;
    prior = new Set(rows.map(p => p.group));
    for (const group of prior) seen.add(group);
  }
  console.log("개발본 기준", new Date(input.end).toISOString(), "상단 25회", total, "고유 묶음", seen.size,
    "가벼운 글", light, "시간당 새 묶음 평균", changes.reduce((a,b) => a+b, 0) / changes.length);
  console.log("시간별 새 묶음 수", changes.join(", "));
}

replay().catch(error => {
  console.error("편성 재현 실패", error?.cause?.code ?? error?.code ?? error?.name);
  process.exitCode = 1;
}).finally(() => db.$client.end());
