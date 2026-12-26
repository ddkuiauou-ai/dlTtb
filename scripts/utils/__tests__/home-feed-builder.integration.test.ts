import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { validateHomeFeedGeneration } from "../home-feed-generation";

const database = process.env.HOME_FEED_FIXTURE_DATABASE;
const repository = process.cwd();
const tsxLoader = pathToFileURL(path.join(repository, "node_modules/tsx/dist/loader.mjs")).href;

test("actual home JSON builder publishes complete fixture generations without predicted SSR exclusions", { skip: !database, timeout: 60000 }, async () => {
  assert.ok(database?.endsWith("_fixture"), "HOME_FEED_FIXTURE_DATABASE must name a dedicated *_fixture database");
  const host = process.env.HOME_FEED_FIXTURE_HOST ?? "127.0.0.1";
  const port = Number(process.env.HOME_FEED_FIXTURE_PORT ?? 5432);
  const user = process.env.HOME_FEED_FIXTURE_USER ?? process.env.USER;
  const password = process.env.HOME_FEED_FIXTURE_PASSWORD;
  const client = new Client({ host, port, user, password, database, connectionTimeoutMillis: 5000 });
  const schema = `home_feed_${randomUUID().replaceAll("-", "")}`;
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "home-feed-builder-"));
  const output = path.join(directory, "public/data/home/v1/24h/fresh");
  let schemaCreated = false;
  try {
    await client.connect();
    assert.equal((await client.query("SELECT current_database() AS name")).rows[0].name, database);
    await client.query(`CREATE SCHEMA ${schema}`);
    schemaCreated = true;
    await client.query(`SET search_path TO ${schema}`);
    await client.query(`
      CREATE TABLE posts (id text PRIMARY KEY, url text, title text, site text, board text, comment_count integer, like_count integer, view_count integer, timestamp timestamptz, content text, content_html text, is_deleted boolean, list_thumbnail_url text, list_thumbnail_metadata jsonb);
      CREATE TABLE sites (id text, board text, name text, board_name text);
      CREATE TABLE post_images (post_id text, url text, width integer, height integer, file_size bigint, mime_type text, is_animated boolean, image_metadata jsonb);
      CREATE TABLE post_embeds (post_id text, type text, thumbnail text, url text, mime_type text);
      CREATE TABLE cluster_posts (post_id text, cluster_id text);
      CREATE TABLE clusters (id text, size integer);
      INSERT INTO sites VALUES ('fixture', 'board', 'Fixture', 'Test board');
    `);
    const seed = async (count: number) => {
      await client.query("TRUNCATE posts");
      await client.query(`
        INSERT INTO posts (id, url, title, site, board, comment_count, like_count, view_count, timestamp, content, is_deleted)
        SELECT 'post-' || n, 'https://example.test/' || n, 'Fixture ' || n, 'fixture', 'board', 0, 0,
          1000 - n, NOW() - (n + 1) * INTERVAL '1 minute', '', FALSE
        FROM generate_series(0, $1::integer - 1) AS n
      `, [count]);
    };
    const build = async () => {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(process.execPath, ["--import", tsxLoader, path.join(repository, "scripts/build-main-json.ts")], {
          cwd: directory,
          env: { ...process.env, NODE_ENV: "production", POSTGRES_HOST: host, POSTGRES_PORT: String(port), POSTGRES_USER: user, POSTGRES_PASSWORD: password ?? "", POSTGRES_DB: database, PGOPTIONS: `-c search_path=${schema} -c default_transaction_read_only=on`, RANGE: "24h", SECTION: "fresh", PAGE_SIZE: "20", MAX_PAGES: "10" },
          stdio: ["ignore", "pipe", "pipe"],
        });
        let output = "";
        child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); });
        child.stderr.on("data", (chunk: Buffer) => { output += chunk.toString(); });
        const timeout = setTimeout(() => { child.kill(); reject(new Error("Fixture builder timed out")); }, 25000);
        child.on("error", (error) => { clearTimeout(timeout); reject(error); });
        child.on("exit", (code) => {
          clearTimeout(timeout);
          if (code === 0) resolve(); else reject(new Error(`Fixture builder failed (${code}): ${output}`));
        });
      });
      return validateHomeFeedGeneration(output);
    };

    await seed(65);
    await client.query(`
      INSERT INTO post_images VALUES
        ('post-0', 'https://example.test/big.jpg', 3200, 3000, 1000000, 'image/jpeg', false),
        ('post-0', 'https://example.test/animated.webp', 640, 640, 30000, 'image/webp', true),
        ('post-0', 'https://example.test/unknown.jpg', NULL, NULL, NULL, NULL, NULL),
        ('post-0', 'https://example.test/static.png', 640, 480, 54000, 'image/png', false),
        ('post-1', 'https://example.test/long.jpg', 800, 10000, 5500000, 'image/jpeg', false);
      INSERT INTO post_images (post_id, url, image_metadata) VALUES
        ('post-2', 'https://simg.donga.com/blocked.jpg', '{"probe_reason":"cdn_prior_401"}'),
        ('post-2', 'https://another.test/available.jpg', '{"probe_reason":"cdn_prior_401"}'),
        ('post-3', 'https://simg.donga.com/blocked.jpg', '{"probe_reason":"cdn_prior_401"}');
      INSERT INTO post_images (post_id, url, width, height, file_size, mime_type, is_animated) VALUES
        ('post-4', 'https://example.test/unknown.jpg', NULL, NULL, NULL, NULL, NULL),
        ('post-4', 'https://example.test/small.gif', 240, 120, 6000, 'image/gif', true),
        ('post-4', 'https://example.test/still.jpg', 800, 12000, 1400000, 'image/jpeg', false);
      INSERT INTO post_embeds VALUES ('post-1', 'X', 'https://example.test/x.jpg', 'https://x.com/user/status/123456789', NULL);
      UPDATE posts SET site = 'dogdrip', list_thumbnail_url = 'https://www.dogdrip.net/files/thumbnails/123/100x100.crop.jpg?t=456',
        list_thumbnail_metadata = '{"file_size":3300,"is_animated":false,"probe_status":"ok"}' WHERE id = 'post-0';
    `);
    const first = await build();
    assert.equal(first.seedPolicy, "live-seed-dedupe");
    assert.equal(first.lastPage, 5);
    const ids = Array.from({ length: first.pages }, (_, index) => JSON.parse(fs.readFileSync(path.join(output, `page-${index + 2}.json`), "utf8")).posts).flat().map((post: { id: string }) => post.id);
    const [photo, embed, alternate, blocked, still] = JSON.parse(fs.readFileSync(path.join(output, "page-2.json"), "utf8")).posts;
    assert.equal(photo.thumbnail, "https://example.test/static.png");
    assert.deepEqual(photo.thumbnailMeta, {
      width: 640, height: 480, bytes: 54000, mime: "image/png", animated: false,
      listUrl: "https://www.dogdrip.net/files/thumbnails/123/100x100.crop.jpg?t=456", listBytes: 3300, listAnimated: false,
    });
    assert.equal(embed.thumbnail, "https://example.test/x.jpg");
    assert.equal(embed.thumbnailMeta, undefined);
    assert.equal(alternate.thumbnail, "https://another.test/available.jpg");
    assert.equal(blocked.thumbnail, null);
    assert.equal(still.thumbnail, "https://example.test/still.jpg");
    assert.deepEqual(ids, Array.from({ length: 65 }, (_, index) => `post-${index}`));
    const actualSeedIds = new Set(ids.slice(0, 36));
    const actualUpperIds = new Set(["post-40", "post-41", "post-42", "post-55", "post-56", "post-57", "post-58", "post-59", "post-60"]);
    const appended = ids.filter((id: string) => !actualSeedIds.has(id) && !actualUpperIds.has(id));
    assert.equal(appended.length, 20);
    assert.ok(appended.includes("post-36"));

    await seed(3);
    const second = await build();
    assert.equal(second.lastPage, 2);
    assert.deepEqual(fs.readdirSync(output).sort(), ["manifest.json", "page-2.json"]);
    await seed(0);
    const empty = await build();
    assert.equal(empty.lastPage, 1);
    assert.equal(empty.hasMore, false);
    assert.deepEqual(fs.readdirSync(output), ["manifest.json"]);
  } finally {
    if (schemaCreated) await client.query(`DROP SCHEMA ${schema} CASCADE`);
    await client.end();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
