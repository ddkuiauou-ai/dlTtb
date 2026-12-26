import type { Post } from "./types";
import { getHomeReaderHref } from "./home-reader";

// Keep the producer's reaction order on ties. A player preview alone does
// not imply that the article has a readable picture.
export function readability(post: Post) {
  if (!getHomeReaderHref(post)) return 0;
  const text = !!post.content?.replace(/[\s\u200B-\u200D\uFEFF]/g, "");
  return text && getHomeReaderHref({ ...post, content: null }) ? 2 : 1;
}

export function chooseIssueSources(posts: Post[], selection: readonly string[] | null) {
  if (!selection) return posts;
  const allowed = new Set(selection);
  return posts.flatMap(post => {
    if (allowed.has(post.communityId)) {
      if (post.issueCoverId && !post.alternatives?.some(p => p.id === post.issueCoverId && allowed.has(p.communityId))) {
        return [{ ...post, issueCoverId: undefined }];
      }
      return [post];
    }
    const match = post.alternatives?.find(p => allowed.has(p.communityId));
    if (!match) return [];
    return [{
      ...match,
      clusterSize: match.clusterSize ?? post.clusterSize,
      ...(post.issueMembers ? { issueMembers: post.issueMembers } : {}),
      alternatives: post.alternatives?.filter(p => p.id !== match.id && allowed.has(p.communityId)),
    }];
  });
}
