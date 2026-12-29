'use client'
import { Show, SignInButton, UserButton } from "@clerk/react";

import { startTransition, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Menu, X } from "lucide-react"
import { restoreCommunitySelection, setCommunitySelection, useCommunitySelection } from "@/lib/communityFilter"
import CommunityPresenceSelector, { HomeCommunityPicker, type CommunityItem } from "@/components/community-presence-selector";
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
  homeControls?: boolean;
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

export function HeaderClient({ communities, refreshOnPull, homeControls = refreshOnPull }: HeaderClientProps) {
  const selectedIds = useCommunitySelection();
  const desktop = useSyncExternalStore(subscribeToDesktop, getDesktopSnapshot, () => false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [homePanel, setHomePanel] = useState<'communities' | 'menu' | null>(null);
  const communityTrigger = useRef<HTMLButtonElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const restoreMenuFocus = useRef(false);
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
  const prepareHomeSearch = useCallback((method: 'shortcut' | 'click') => {
    setHomePanel(null);
    if (method !== 'shortcut') return;
    if (homePanel === 'communities') return communityTrigger.current;
    if (homePanel === 'menu') return menuTrigger.current;
  }, [homePanel]);

  const desktopAuth = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && (
    <>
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
    </>
  );
  const menuAuth = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && (
    <>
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
    </>
  );

  return (
    <header data-compact-home-header={homeControls || undefined} className="sticky top-0 z-50 border-b bg-card text-card-foreground">
      {refreshOnPull && <TopRefreshOnScroll onRefresh={refreshHome} />}
      <div className={cn('mx-auto w-full px-4', homeControls ? 'max-w-[1160px] sm:px-6' : 'max-w-screen-xl')}>
        <div className={cn('flex h-[60px] items-center', homeControls ? 'justify-between gap-2' : 'gap-3 md:h-16 md:gap-4')}>
          <div className={cn('flex shrink-0 items-center whitespace-nowrap', !homeControls && 'flex-1 gap-3 md:flex-none md:gap-4')}>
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
              <MobomLogo
                size={homeControls && !desktop ? 26 : 34}
                className={homeControls ? 'h-7 w-[4.5rem] md:h-8 md:w-[5.6rem]' : undefined}
                {...logoCue}
                pause={readingPost || pathname.startsWith('/posts/')}
              />
            </Link>
            {!homeControls && <span className="shrink-0 rounded-md bg-muted px-2 py-1 text-xs font-medium text-foreground">인기글 모아보기</span>}
          </div>

          {homeControls ? (
            <div className="flex items-center gap-1.5 sm:gap-2">
              <HomeCommunityPicker
                key={pathname}
                items={communities}
                value={selectedIds}
                open={homePanel === 'communities'}
                onOpenChange={open => setHomePanel(current => open ? 'communities' : current === 'communities' ? null : current)}
                onChange={handleCommunitiesChange}
                triggerRef={communityTrigger}
              />
              <SearchBar home onOpenRequest={prepareHomeSearch} />
              <Popover open={homePanel === 'menu'} onOpenChange={open => {
                if (open) playLogo('sequence-reading');
                setHomePanel(current => open ? 'menu' : current === 'menu' ? null : current);
              }}>
                <PopoverTrigger asChild>
                  <Button
                    ref={menuTrigger}
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={homePanel === 'menu' ? '메뉴 닫기' : '메뉴 열기'}
                    className="shrink-0 rounded-lg border-border bg-card shadow-none min-[1100px]:hidden [@media(pointer:coarse)]:size-11"
                  >
                    {homePanel === 'menu' ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  align="end"
                  sideOffset={10}
                  collisionPadding={12}
                  aria-label="메뉴"
                  className="z-[51] max-h-[var(--radix-popover-content-available-height)] w-[min(21rem,calc(100vw-1.5rem))] overflow-y-auto overscroll-contain rounded-xl border-border bg-card p-3 motion-reduce:animate-none data-[state=closed]:animate-none min-[1100px]:hidden"
                  onEscapeKeyDown={() => { restoreMenuFocus.current = true; }}
                  onCloseAutoFocus={event => {
                    event.preventDefault();
                    if (restoreMenuFocus.current) menuTrigger.current?.focus({ preventScroll: true });
                    restoreMenuFocus.current = false;
                  }}
                >
                  <nav aria-label="카테고리 및 계정" className="space-y-3">
                    <CategoryList onNavigate={() => setHomePanel(null)} />
                    {menuAuth}
                  </nav>
                </PopoverContent>
              </Popover>
              <div className="hidden items-center min-[1100px]:flex">{desktopAuth}</div>
            </div>
          ) : (
            <>
              <div className="hidden min-w-0 flex-1 items-center justify-end gap-2 md:flex">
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
                <div className={cn('min-w-8 shrink-0', communityExpanded ? 'w-8' : 'w-80')}>
                  <SearchBar compact={communityExpanded} />
                </div>
                {desktopAuth}
              </div>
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
            </>
          )}
        </div>

        {!homeControls && mobileMenuOpen && (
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
            {menuAuth}
          </nav>
        )}
      </div>
    </header>
  )
}
