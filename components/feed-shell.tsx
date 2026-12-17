import type { ReactNode } from "react";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { Sidebar } from "@/components/sidebar";
import { CommunityDisplayNamesProvider } from "@/context/community-display-names";
import { getCommunityShortName } from "@/lib/community-sites";
import { getSites } from "@/lib/queries";
import type { PreviewKeywords } from "@/lib/home-sections";

export async function FeedShell({ children, initialSites, refreshOnPull = false, previewKeywords }: {
  children: ReactNode;
  initialSites?: Awaited<ReturnType<typeof getSites>>;
  refreshOnPull?: boolean;
  previewKeywords?: PreviewKeywords;
}) {
  const sites = initialSites ?? await getSites();
  const shortNames = new Map<string, string>();
  for (const { id, shortName } of sites) {
    const label = shortName?.trim();
    if (label && !shortNames.has(id)) shortNames.set(id, label);
  }
  for (const { id } of sites) {
    if (shortNames.has(id)) continue;
    const fallback = getCommunityShortName(id);
    if (fallback) shortNames.set(id, fallback);
  }

  return (
    <div className="min-h-screen bg-muted">
      <Header refreshOnPull={refreshOnPull} homeControls />
      <main className="@container/home mx-auto w-full max-w-[1160px] px-4 py-5 sm:px-6 sm:py-6">
        <div className="grid min-w-0 items-start gap-5 @min-[1040px]/home:grid-cols-[minmax(0,1fr)_182px]">
          <div className="min-w-0">
            <CommunityDisplayNamesProvider shortNames={Object.fromEntries(shortNames)}>
              {children}
            </CommunityDisplayNamesProvider>
          </div>
          <aside aria-label="글 탐색" className="sticky top-[72px] hidden max-h-[calc(100dvh-84px)] overflow-y-auto rounded-lg border border-border bg-background @min-[1040px]/home:block">
            <Sidebar compact previewKeywords={previewKeywords} />
          </aside>
        </div>
      </main>
      <Footer />
    </div>
  );
}
