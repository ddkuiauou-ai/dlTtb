import { FeedShell } from "@/components/feed-shell";
import { DiscoveryLinks } from "@/context/home-post-links";
import { currentEdition } from "@/lib/discovery/server";
import { publishedIssues } from "@/lib/discovery/edition";

export default async function CategoryLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const edition = await currentEdition();
  return <DiscoveryLinks issues={publishedIssues(edition)} preview={edition?.preview}>
    <FeedShell previewKeywords={edition?.keywords}>{children}</FeedShell>
  </DiscoveryLinks>;
}
