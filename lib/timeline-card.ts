import type { Post } from "./types";
import { getHomeReaderHttpUrl } from "./home-reader";

// The public timeline carries display metadata. A full article belongs to a
// separately generated issue, never inside every pagination response.
export function timelineCard(post:Post):Post {
  const card = { ...post, url:getHomeReaderHttpUrl(post.url) ?? "", readerAvailable:false,
    clusterId:null, clusterSize:null };
  delete card.content;
  return card;
}
