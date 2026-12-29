import type { Range } from "./types";

// A keyword URL contains the word itself. Static JSON lives in a directory
// whose name is its percent-encoded slug, including the literal percent signs.
export function keywordSlug(keyword: string) {
  if (!keyword.trim() || keyword === "." || keyword === "..") throw new Error("Invalid keyword");
  return encodeURIComponent(keyword);
}

export function keywordJsonBase(keyword: string, range: Range) {
  return `/data/keywords/${encodeURIComponent(keywordSlug(keyword))}/v1/${range}`;
}
