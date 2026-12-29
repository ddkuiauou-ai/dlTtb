import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { readWindow } from "../../discovery/snapshot";

// Mirror the producer's scope constraint in temporary tables. Only the same
// dedicated loopback database as the feed consumer suite may be used.
test("global keys pin a cutoff, selected_posts keys pin an explicit set of IDs", {
  skip: process.env.HOME_FEED_CONSUMER_FIXTURE !== "1",
}, async () => {
  assert.equal(process.env.POSTGRES_HOST, "127.0.0.1");
  assert.equal(process.env.POSTGRES_PORT, "55442");
  assert.equal(process.env.POSTGRES_USER, "fixture");
  assert.equal(process.env.POSTGRES_DB, "iss_web_fixture");
  const client = new Client({ host: "127.0.0.1", port: 55442, user: "fixture", database: "iss_web_fixture" });
  await client.connect();
  try {
    await client.query(`
      BEGIN;
      CREATE TEMP TABLE posts (id text, timestamp timestamptz, is_deleted boolean);
      CREATE TEMP TABLE is_list_home (
        home_key text PRIMARY KEY, scope text, post_ids text[], window_end timestamptz,
        computed_at timestamptz DEFAULT NOW(), keywords_6h jsonb DEFAULT '[]'::jsonb,
        CHECK ((scope='global') = (cardinality(post_ids)=0))
      );
      INSERT INTO is_list_home(home_key, scope, post_ids, window_end) VALUES
        (repeat('a',64),'global','{}',now()-interval '1 hour'),
        (repeat('b',64),'selected_posts','{chosen}',now()-interval '1 hour'),
        (repeat('c',64),'global','{}',now()-interval '4 hours'),
        (repeat('d',64),'global','{}',now()+interval '1 hour');
      INSERT INTO posts VALUES
        ('chosen', now()-interval '2 hours', false),
        ('outside', now()-interval '1 hour', false),
        ('deleted', now()-interval '2 hours', true),
        ('later', now()-interval '30 minutes', false),
        ('old', now()-interval '8 days', false),
        ('future', now()+interval '1 hour', false);
    `);
    const tx = drizzle(client);
    const global = await readWindow(tx, "a".repeat(64), false);
    assert.deepEqual(global.post_ids, ["outside", "chosen"]);
    assert.equal(global.key, "a".repeat(64));
    const selected = await readWindow(tx, "latest", true);
    assert.equal(selected.end, global.end);
    assert.deepEqual(selected.post_ids, ["chosen"]);
    assert.deepEqual((await readWindow(tx, undefined, false)).post_ids, ["later", "outside", "chosen"]);
    for (const key of ["b", "c", "d", "e"]) {
      await assert.rejects(readWindow(tx, key.repeat(64), false), /No valid discovery window/);
    }
    await assert.rejects(readWindow(tx, global.key, true), /No valid discovery window/);
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
});
