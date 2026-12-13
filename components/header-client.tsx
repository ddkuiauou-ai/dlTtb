'use client'
import { Show, SignInButton, UserButton } from "@clerk/react";

import { startTransition, useCallback, useEffect, useState, useSyncExternalStore } from "react"
import { Button } from "@/components/ui/button"
import { Menu, X } from "lucide-react"
import { restoreCommunitySelection, setCommunitySelection, useCommunitySelection } from "@/lib/communityFilter"
import CommunityPresenceSelector, { type CommunityItem } from "@/components/community-presence-selector";
import { SearchBar } from "@/components/search-bar";
import { LogIn } from "@/components/animate-ui/icons/log-in";
import { AnimateIcon } from "@/components/animate-ui/icons/icon";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { MobomLogo, type MobomLogoMotion } from "@/components/mobom-logo";
import { CategoryList } from "@/components/category-list.client";
import TopRefreshOnScroll from "@/components/top-refresh-on-scroll";
import { useModal } from "@/context/modal-context";

interface HeaderClientProps {
  communities: CommunityItem[];
  refreshOnPull?: boolean;
}

const desktopMediaQuery = '(min-width: 48rem)';

function subscribeToDesktop(onChange: () => void) {
  const query = window.matchMedia(desktopMediaQuery);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

function getDesktopSnapshot() {
  return window.matchMedia(desktopMediaQuery).matches;
}

export function HeaderClient({ communities, refreshOnPull }: HeaderClientProps) {
  const selectedIds = useCommunitySelection();
  const desktop = useSyncExternalStore(subscribeToDesktop, getDesktopSnapshot, () => false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const pathname = usePathname();
  const [expandedCommunityPath, setExpandedCommunityPath] = useState<string | null>(null);
  const communityExpanded = expandedCommunityPath !== null && expandedCommunityPath === pathname;
  const handleCommunityExpansion = useCallback((expanded: boolean) => {
    setExpandedCommunityPath(current => expanded ? pathname : current === pathname ? null : current);
  }, [pathname]);
  const router = useRouter();
  const { isOpen: readingPost } = useModal();
  const [logoCue, setLogoCue] = useState<{ motion: MobomLogoMotion; playId: number }>({ motion: 'orbit', playId: 0 });
  const playLogo = useCallback((motion: MobomLogoMotion) => {
    setLogoCue(cue => ({ motion, playId: cue.playId + 1 }));
  }, []);
  const refreshHome = useCallback(() => {
    playLogo('slide');
    startTransition(() => {
      router.refresh();
      playLogo('orbit');
    });
  }, [playLogo, router]);

  useEffect(() => {
    restoreCommunitySelection(communities.map(community => community.id));
  }, [communities]);

  const handleCommunitiesChange = (idsOrAll: string[] | null) => {
    setCommunitySelection(idsOrAll);
    playLogo('colors');
  };

  return (
    <header className="sticky top-0 z-50 border-b bg-card text-card-foreground">
      {refreshOnPull && <TopRefreshOnScroll onRefresh={refreshHome} />}
      <div className="w-full max-w-screen-xl mx-auto px-4">
        <div className="flex h-[60px] items-center gap-3 md:h-16 md:gap-4">
          <div className="flex shrink-0 flex-1 items-center gap-3 whitespace-nowrap md:flex-none md:gap-4">
            <Link
              href="/"
              aria-label="모봄 홈"
              className="-m-1.5 inline-flex shrink-0 rounded-sm p-1.5 text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              onFocus={event => {
                if (!readingPost && event.currentTarget.matches(':focus-visible')) playLogo('sequence-clockwise');
              }}
              onPointerEnter={event => {
                if (!readingPost && event.pointerType === 'mouse' && matchMedia('(min-width: 1024px)').matches) playLogo('tile-orbit');
              }}
              onNavigate={event => {
                if (pathname !== '/') return;
                event.preventDefault();
                window.scrollTo({ top: 0 });
                refreshHome();
              }}
            >
              <MobomLogo size={34} {...logoCue} pause={readingPost || pathname.startsWith('/posts/')} />
            </Link>
            <span className="shrink-0 rounded-md bg-muted px-2 py-1 text-xs font-medium text-foreground">인기글 모아보기</span>
          </div>

          {/* Right: Search Bar & Community Selector */}
          <div className="min-w-0 flex-1 hidden md:flex items-center justify-end gap-2">
            <CommunityPresenceSelector
              key={pathname}
              items={communities}
              value={selectedIds}
              size="sm"
              overlap="tight"
              tooltipSide="bottom"
              tooltipOffset={10}
              hoverLift="-20%"
              className="shrink-0"
              loadIcons={desktop}
              onExpansionChange={handleCommunityExpansion}
              onChange={handleCommunitiesChange}
            />
            <div className={cn(
              "min-w-8 shrink-0",
              communityExpanded ? "w-8" : "w-80",
            )}>
              <SearchBar compact={communityExpanded} />
            </div>
            <Show when="signed-out">
              <SignInButton>
                <Button type="button" variant="ghost" size="icon" className="size-9" aria-label="로그인">
                  <AnimateIcon animateOnHover>
                    <LogIn className="h-5 w-5" />
                  </AnimateIcon>
                </Button>
              </SignInButton>
            </Show>
            <Show when="signed-in">
              <UserButton />
            </Show>
          </div>

          {/* Mobile Menu Button */}
          <div className="md:hidden">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={mobileMenuOpen ? '메뉴 닫기' : '메뉴 열기'}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-navigation"
              onClick={() => {
                if (!mobileMenuOpen) playLogo('sequence-reading');
                setMobileMenuOpen(!mobileMenuOpen);
              }}
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </Button>
          </div>
        </div>

        {/* Mobile Navigation */}
        {mobileMenuOpen && (
          <nav id="mobile-navigation" aria-label="모바일 탐색" className="max-h-[calc(100dvh-60px)] space-y-4 overflow-y-auto border-t py-4 md:hidden">
            <SearchBar />
            <div className="overflow-x-auto">
              <CommunityPresenceSelector
                key={pathname + '-mobile'}
                items={communities}
                value={selectedIds}
                size="sm"
                overlap="tight"
                tooltipSide="bottom"
                tooltipOffset={10}
                hoverLift="-20%"
                className="mx-auto w-max"
                loadIcons={!desktop}
                onChange={handleCommunitiesChange}
              />
            </div>
            <CategoryList onNavigate={() => setMobileMenuOpen(false)} />
            <Show when="signed-out">
              <SignInButton>
                <Button type="button" variant="ghost" className="w-full justify-start">
                  <LogIn aria-hidden="true" /> 로그인
                </Button>
              </SignInButton>
            </Show>
            <Show when="signed-in">
              <UserButton />
            </Show>
          </nav>
        )}
      </div>
    </header>
  )
}
