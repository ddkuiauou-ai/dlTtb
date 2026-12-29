import MiniSearch, { type Query, type SearchResult } from "minisearch";
import { getHomeReaderHttpUrl, getHomeReaderImageUrl } from "./home-reader";
import { issueHref } from "./discovery/edition";
import { discoveryCategories } from "./discovery/categories";

export type SearchDocument = {
  id: string; title: string; url?: string; image?: string; categories?: string[];
  content?: string; keywords?: string;
};

export const searchFields = {
  fields: ["title", "content", "keywords"],
  storeFields: ["id", "title", "image", "url", "categories"],
  idField: "id",
};
const searchOptions = { prefix: true, fuzzy: 0.2, combineWith: "AND" } as const;

// A leading category narrows a multi-word query. The rest must still match
// in the document. Synonyms expand one term, never the entire AND query.
export function searchHint(query: string) {
  const terms = query.trim().split(/\s+/);
  const category = terms.length > 1 && Object.hasOwn(discoveryCategories, terms[0]) ? terms[0] : null;
  const expanded = terms.includes("쇼킹");
  const hint = [category && category + " 분류", expanded && "‘충격’도 함께 검색"].filter(Boolean).join(" · ");
  return { terms, category, expanded, hint };
}

export function searchDocuments(index: MiniSearch<SearchDocument>, query: string) {
  const { terms, category, expanded } = searchHint(query);
  const text = terms.slice(category ? 1 : 0).join(" ");
  const search: Query = expanded
    ? { combineWith: "AND", queries: text.split(/\s+/).map(term => term === "쇼킹"
      ? { combineWith: "OR" as const, queries: [term, "충격"] } : term) }
    : text;
  const results = index.search(search, searchOptions) as (SearchResult & SearchDocument)[];
  return category ? results.filter(result => result.categories?.includes(category)) : results;
}

export function buildSearchDocuments(items: {
  id: string; title: string; url: unknown; image?: unknown; content?: string | null;
  keywords?: unknown; categories?: unknown;
}[]) {
  const strings = (a: unknown) => Array.isArray(a) ? a.filter((s): s is string => typeof s === "string" && !!s.trim()) : [];
  const search = new MiniSearch<SearchDocument>(searchFields);
  for (const item of items) {
    const url = getHomeReaderHttpUrl(item.url);
    if (!url) continue;
    const categories = strings(item.categories);
    search.add({
      id: item.id, title: item.title, url, image: getHomeReaderImageUrl(item.image) ?? undefined,
      content: item.content ?? "", categories, keywords: [...categories, ...strings(item.keywords)].join(" "),
    });
  }
  return search;
}

export function resultHref(item: { id: string; url?: unknown }, issues: Readonly<Record<string, string>>) {
  return Object.hasOwn(issues, item.id) ? issueHref(issues[item.id]) : getHomeReaderHttpUrl(item.url);
}
