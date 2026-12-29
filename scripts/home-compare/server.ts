import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { loadComparison, loadArticle } from "./snapshot";
import { comparisonHandler, port } from "./http";

if ((process.env.NODE_ENV && process.env.NODE_ENV !== "development")
  || process.env.NEXT_PHASE === "phase-production-build" || process.env.MOBOM_HOME_KEY) {
  throw new Error("홈 비교는 로컬 개발 환경에서만 열 수 있습니다.");
}
Object.assign(process.env, { NODE_ENV: "development" });

const script = execFileSync("bun", [
  "build", "./scripts/home-compare/client.tsx", "--target", "browser", "--production", "--minify",
], { maxBuffer: 3_000_000, windowsHide: true });
const css = readFileSync("scripts/home-compare/style.css");
const server = createServer(comparisonHandler(loadComparison, loadArticle, { script, css }));
server.on("error", (error: NodeJS.ErrnoException) => {
  console.error(error.code === "EADDRINUSE" ? "이미 5006 포트를 사용 중입니다." : "홈 비교 서버 시작 실패");
  process.exitCode = 1;
});
server.listen(port, "127.0.0.1", () => {
  console.log(`모봄 홈 비교  http://127.0.0.1:${port}/  (개발 DB 읽기 전용)`);
});
