import assert from "node:assert/strict";
import test from "node:test";
import { keywordJsonBase, keywordSlug } from "../keyword-path";

test("한글 키워드 주소와 정적 파일 경로를 각각 한 번 해석하면 글자와 디렉터리가 맞는다", () => {
  for (const word of ["산책", "올해의 여행", "100% 만족", "AI", "C++", "A&B"]) {
    const slug = keywordSlug(word);
    assert.equal(decodeURIComponent(slug), word);
    const url = new URL(keywordJsonBase(word, "1w") + "/page-2.json", "https://example.invalid");
    assert.equal(decodeURIComponent(url.pathname), `/data/keywords/${slug}/v1/1w/page-2.json`);
  }
});

test("경로 자체를 뜻하는 키워드로 파일을 생성하지 않는다", () => {
  for (const word of ["", " ", ".", ".."]) assert.throws(() => keywordSlug(word));
});
