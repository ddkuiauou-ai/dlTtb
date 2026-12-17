import { FeedShell } from "@/components/feed-shell";

export default function CategoryLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <FeedShell>{children}</FeedShell>;
}
