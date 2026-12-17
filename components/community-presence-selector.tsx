
'use client';

import * as React from 'react';
import { motion, LayoutGroup } from 'motion/react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { AvatarGroup, AvatarGroupTooltip } from '@/components/animate-ui/components/avatar-group';
import { cn } from '@/lib/utils';
import { TooltipProvider } from "@/components/animate-ui/components/tooltip";
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Check, ChevronDown, Search } from 'lucide-react';

// Types and Constants
// =================================================================

export type CommunityItem = {
  id: string;
  label: string;
  shortLabel?: string;
  iconUrl?: string | null;
};

export interface CommunityPresenceSelectorProps {
  items: CommunityItem[];
  className?: string;
  size?: 'sm' | 'md' | 'lg';
  value: readonly string[] | null;
  onChange: (selected: string[] | null) => void;
  onExpansionChange?: (expanded: boolean) => void;
  tooltipSide?: 'top' | 'bottom' | 'left' | 'right';
  tooltipOffset?: number;
  overlap?: 'tight' | 'normal';
  hoverLift?: string | number;
  loadIcons?: boolean;
}

const AVATAR_MOTION_TRANSITION = { type: 'spring' as const, stiffness: 200, damping: 25 };
const GROUP_CONTAINER_TRANSITION = { type: 'spring' as const, stiffness: 150, damping: 20 };
const COLLAPSE_DURATION = 500; // Keep search compact until the avatars settle.
const SELECTION_DURATION = 500;
const FOCUS_RING = 'rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

type FocusTarget = 'first' | 'trigger' | { communityId: string };

// Helper Components
// =================================================================

const MemoizedTooltipContent = React.memo(({ label }: { label: string }) => {
  return <p>{label}</p>;
});
MemoizedTooltipContent.displayName = 'MemoizedTooltipContent';

function fallbackText(label: string) {
  if (!label) return '?';
  const t = label.trim();
  if (/\s/.test(t)) {
    const parts = t.split(/\s+/).filter(Boolean);
    const head = parts[0] || t;
    return head.slice(0, 2);
  }
  return t.slice(0, 2);
}

function getSelectedIds(items: CommunityItem[], value: CommunityPresenceSelectorProps['value']) {
  return items.filter(item => value === null || value.includes(item.id)).map(item => item.id);
}

function toggleCommunity(items: CommunityItem[], selectedIds: string[], id: string) {
  const next = selectedIds.includes(id)
    ? selectedIds.filter(selectedId => selectedId !== id)
    : [...selectedIds, id];
  return next.length === items.length ? null : next;
}

// View Components (Memoized for Performance)
// =================================================================

const CollapsedView = React.memo(({ selected, items, dims, loadIcons, hasExpanded, onOpen }: {
  selected: CommunityItem[];
  items: CommunityItem[];
  dims: { s: string, b: string };
  loadIcons: boolean;
  hasExpanded: boolean;
  onOpen: (focusFirst: boolean) => void;
}) => {
  const firstSelected = selected[0] ?? items[0];
  if (!firstSelected) return null;

  return (
    <div className={cn("relative grid place-items-center", dims.s)}>
      {items.map((c, i) => (
        <motion.div
          key={c.id}
          layoutId={`avatar-${c.id}`}
          className="col-start-1 row-start-1"
          style={{ opacity: c.id === firstSelected.id ? 1 : 0, zIndex: items.length - i }}
          aria-hidden="true"
        >
          <Avatar className={cn(dims.s, dims.b, "border-neutral-300 dark:border-neutral-700")}>
            {loadIcons && (hasExpanded || c.id === firstSelected.id) && c.iconUrl ? <AvatarImage src={c.iconUrl} alt="" referrerPolicy="no-referrer" /> : null}
            <AvatarFallback>{fallbackText(c.label)}</AvatarFallback>
          </Avatar>
        </motion.div>
      ))}
      {selected.length > 1 && (
        <div aria-hidden="true" className="absolute bottom-0 right-0 z-50 flex h-5 min-w-[1.25rem] translate-x-1/2 translate-y-1/4 items-center justify-center rounded-full border-2 border-card bg-foreground px-1.5 text-xs text-background">
          +{selected.length - 1}
        </div>
      )}
      <button
        type="button"
        aria-label="커뮤니티 선택"
        aria-expanded={false}
        data-community-trigger
        className={cn('absolute inset-0 z-[60] cursor-pointer', FOCUS_RING)}
        onClick={event => onOpen(event.detail === 0)}
      />
    </div>
  );
});
CollapsedView.displayName = 'CollapsedView';

const ExpandedView = React.memo(({ selected, unselected, toggle, dims, space, hoverLift, tooltipSide, tooltipOffset, togglingGroup, className, loadIcons }: {
  selected: CommunityItem[];
  unselected: CommunityItem[];
  toggle: (id: string, restoreFocus: boolean) => void;
  dims: { h: string; s: string; b: string };
  space: string;
  hoverLift?: string | number;
  tooltipSide?: 'top' | 'bottom' | 'left' | 'right';
  tooltipOffset?: number;
  togglingGroup: 'selected' | 'unselected' | null;
  className?: string;
  loadIcons: boolean;
}) => (
  <div className={cn('flex items-center justify-center gap-4', className)} role="group" aria-label="커뮤니티 선택">
    {selected.length > 0 && (
      <motion.div layout className={cn('bg-neutral-200 dark:bg-neutral-700/70 p-0.5 rounded-full', togglingGroup === 'selected' ? 'z-5' : 'z-10')} transition={GROUP_CONTAINER_TRANSITION}>
        <AvatarGroup key={selected.map((u: CommunityItem) => u.id).join('_') + '-selected'} className={cn(dims.h, space)} translate={hoverLift} tooltipProps={{ side: tooltipSide, sideOffset: tooltipOffset }} childIsFocusable>
          {selected.map((c: CommunityItem) => (
            <motion.button
              key={c.id}
              type="button"
              data-community-option={c.id}
              aria-label={c.label}
              aria-pressed={true}
              aria-disabled={selected.length === 1 || undefined}
              layoutId={`avatar-${c.id}`}
              className={cn('block cursor-pointer', FOCUS_RING)}
              onClick={event => toggle(c.id, event.detail === 0 || event.currentTarget.matches(':focus-visible'))}
              animate={{ filter: 'grayscale(0)', scale: 1 }}
              transition={AVATAR_MOTION_TRANSITION}
              initial={false}
            >
              <Avatar className={cn(dims.s, dims.b, 'border-neutral-300 dark:border-neutral-700')}>
                {loadIcons && c.iconUrl ? <AvatarImage src={c.iconUrl} alt="" referrerPolicy="no-referrer" /> : null}
                <AvatarFallback>{fallbackText(c.label)}</AvatarFallback>
                <AvatarGroupTooltip><MemoizedTooltipContent label={c.label} /></AvatarGroupTooltip>
              </Avatar>
            </motion.button>
          ))}
        </AvatarGroup>
      </motion.div>
    )}
    {unselected.length > 0 && (
      <motion.div layout className={cn('bg-neutral-200 dark:bg-neutral-700/70 p-0.5 rounded-full', togglingGroup === 'unselected' ? 'z-5' : 'z-10')} transition={GROUP_CONTAINER_TRANSITION}>
        <AvatarGroup key={unselected.map((u: CommunityItem) => u.id).join('_') + '-unselected'} className={cn(dims.h, space)} translate={hoverLift} tooltipProps={{ side: tooltipSide, sideOffset: tooltipOffset }} childIsFocusable>
          {unselected.map((c: CommunityItem) => (
            <motion.button
              key={c.id}
              type="button"
              data-community-option={c.id}
              aria-label={c.label}
              aria-pressed={false}
              layoutId={`avatar-${c.id}`}
              className={cn('block cursor-pointer', FOCUS_RING)}
              onClick={event => toggle(c.id, event.detail === 0 || event.currentTarget.matches(':focus-visible'))}
              animate={{ filter: 'grayscale(1)', scale: 1 }}
              transition={AVATAR_MOTION_TRANSITION}
              initial={false}
            >
              <Avatar className={cn(dims.s, dims.b, 'border-neutral-300 dark:border-neutral-700')}>
                {loadIcons && c.iconUrl ? <AvatarImage src={c.iconUrl} alt="" referrerPolicy="no-referrer" /> : null}
                <AvatarFallback>{fallbackText(c.label)}</AvatarFallback>
                <AvatarGroupTooltip><MemoizedTooltipContent label={c.label} /></AvatarGroupTooltip>
              </Avatar>
            </motion.button>
          ))}
        </AvatarGroup>
      </motion.div>
    )}
  </div>
));
ExpandedView.displayName = 'ExpandedView';

// Main Component
// =================================================================

export default function CommunityPresenceSelector({ items, className, size = 'md', value, onChange, onExpansionChange, tooltipSide = 'top', tooltipOffset = 14, overlap = 'normal', hoverLift, loadIcons = true }: CommunityPresenceSelectorProps) {
  const [togglingGroup, setTogglingGroup] = React.useState<'selected' | 'unselected' | null>(null);
  const [expanded, setExpanded] = React.useState(false);
  const [hasExpanded, setHasExpanded] = React.useState(false);
  const expandedRef = React.useRef(false);
  const pointerInside = React.useRef(false);
  const keepOpenForControl = React.useRef(false);
  const pendingFocus = React.useRef<FocusTarget | null>(null);
  const rail = React.useRef<HTMLDivElement>(null);
  const collapseTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const selectionTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const layoutGroupId = React.useId();

  // Reserve search space in the same render as expansion, including the exit motion.
  const setRailExpanded = React.useCallback((open: boolean) => {
    if (open === expandedRef.current) return;
    expandedRef.current = open;
    clearTimeout(collapseTimer.current);
    collapseTimer.current = undefined;
    setExpanded(open);
    if (open) {
      // Keep the loaded logos on the destination tiles during the return spring.
      setHasExpanded(true);
      onExpansionChange?.(true);
    } else {
      collapseTimer.current = setTimeout(() => {
        onExpansionChange?.(false);
        collapseTimer.current = undefined;
      }, COLLAPSE_DURATION);
    }
  }, [onExpansionChange]);

  React.useEffect(() => {
    return () => {
      clearTimeout(collapseTimer.current);
      onExpansionChange?.(false);
    };
  }, [onExpansionChange]);

  React.useEffect(() => () => clearTimeout(selectionTimer.current), []);

  // Layout groups remount when a tile moves between groups.
  React.useLayoutEffect(() => {
    const target = pendingFocus.current;
    const container = rail.current;
    if (!target || !container) return;
    pendingFocus.current = null;
    const controls = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-community-option]'));
    const button = target === 'trigger'
      ? container.querySelector<HTMLButtonElement>('[data-community-trigger]')
      : target === 'first'
        ? controls[0]
        : controls.find(control => control.dataset.communityOption === target.communityId) ?? controls[0];
    if (typeof target === 'object') {
      // Scroll to the layout destination while the button itself is still in motion.
      button?.closest('[data-slot="tooltip-trigger"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    button?.focus({ preventScroll: true });
  });

  const openFromControl = React.useCallback((focusFirst: boolean) => {
    keepOpenForControl.current = true;
    if (focusFirst) pendingFocus.current = 'first';
    setRailExpanded(true);
  }, [setRailExpanded]);

  const effectiveSelectedIds = React.useMemo(() => getSelectedIds(items, value), [value, items]);

  const selected = React.useMemo(() => items.filter(i => effectiveSelectedIds.includes(i.id)), [items, effectiveSelectedIds]);
  const unselected = React.useMemo(() => items.filter(i => !effectiveSelectedIds.includes(i.id)), [items, effectiveSelectedIds]);
  const orderedItems = React.useMemo(() => [...selected, ...unselected], [selected, unselected]);

  // Memoize display-related values
  const dims = React.useMemo(() => size === 'lg' ? { h: 'h-14', s: 'size-14', b: 'border-4' } : size === 'sm' ? { h: 'h-8', s: 'size-8', b: 'border-2' } : { h: 'h-12', s: 'size-12', b: 'border-3' }, [size]);
  const space = React.useMemo(() => overlap === 'tight' ? '-space-x-2' : '-space-x-3', [overlap]);

  // Memoize callback
  const toggle = React.useCallback((id: string, restoreFocus: boolean) => {
    const has = effectiveSelectedIds.includes(id);
    const next = toggleCommunity(items, effectiveSelectedIds, id);
    if (next?.length === 0) return;
    if (restoreFocus) {
      keepOpenForControl.current = true;
      pendingFocus.current = { communityId: id };
    }
    clearTimeout(selectionTimer.current);
    setTogglingGroup(has ? 'selected' : 'unselected');
    onChange(next);
    selectionTimer.current = setTimeout(() => {
      selectionTimer.current = undefined;
      setTogglingGroup(null);
    }, SELECTION_DURATION);
  }, [effectiveSelectedIds, items, onChange]);

  const renderContent = () => {
    if (expanded) {
      return <ExpandedView selected={selected} unselected={unselected} toggle={toggle} dims={dims} space={space} hoverLift={hoverLift} tooltipSide={tooltipSide} tooltipOffset={tooltipOffset} togglingGroup={togglingGroup} loadIcons={loadIcons} />;
    }
    return <CollapsedView selected={selected} items={orderedItems} dims={dims} loadIcons={loadIcons} hasExpanded={hasExpanded} onOpen={openFromControl} />;
  };

  return (
    <TooltipProvider>
      <div
        ref={rail}
        className={cn('flex items-center justify-center min-h-[64px]', className)}
        onPointerEnter={event => {
          if (event.pointerType !== 'mouse') return;
          pointerInside.current = true;
          const focused = document.activeElement;
          if (focused?.matches('[data-community-trigger]:focus-visible') && event.currentTarget.contains(focused)) {
            openFromControl(true);
          } else {
            setRailExpanded(true);
          }
        }}
        onPointerLeave={event => {
          if (event.pointerType !== 'mouse') return;
          pointerInside.current = false;
          if (!keepOpenForControl.current) setRailExpanded(false);
        }}
        onFocus={event => {
          if (event.target.matches('[data-community-option]:focus-visible')) keepOpenForControl.current = true;
        }}
        onBlur={event => {
          if (!keepOpenForControl.current || pendingFocus.current || event.currentTarget.contains(event.relatedTarget)) return;
          keepOpenForControl.current = false;
          if (!pointerInside.current) setRailExpanded(false);
        }}
        onKeyDown={event => {
          if (event.key !== 'Escape' || !expandedRef.current) return;
          event.preventDefault();
          event.stopPropagation();
          keepOpenForControl.current = false;
          pendingFocus.current = 'trigger';
          setRailExpanded(false);
        }}
      >
        <LayoutGroup id={layoutGroupId}>{renderContent()}</LayoutGroup>
      </div>
    </TooltipProvider>
  );
}

const featuredCommunityIds = ['damoang', 'fmkorea', 'bobae'];

function PickerAvatar({ site, stacked = false }: { site: CommunityItem; stacked?: boolean }) {
  return (
    <Avatar className={cn(
      'items-center justify-center text-[11px] font-bold',
      stacked ? 'size-6 border border-card bg-foreground text-background' : 'size-7 bg-muted',
    )} aria-hidden="true">
      {site.iconUrl && (
        <AvatarImage
          src={site.iconUrl}
          alt=""
          referrerPolicy="no-referrer"
          className={cn('size-[68%] object-contain', stacked && 'rounded-full bg-card p-0.5')}
        />
      )}
      <AvatarFallback className="bg-transparent">{fallbackText(site.shortLabel ?? site.label)}</AvatarFallback>
    </Avatar>
  );
}

interface HomeCommunityPickerProps extends Pick<CommunityPresenceSelectorProps, 'items' | 'value' | 'onChange'> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
}

export function HomeCommunityPicker({ items, value, onChange, open, onOpenChange, triggerRef }: HomeCommunityPickerProps) {
  const [query, setQuery] = React.useState('');
  const titleId = React.useId();
  const restoreFocus = React.useRef(false);
  const hoverOnly = React.useRef(false);
  const hoverTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const showAllButton = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => () => clearTimeout(hoverTimer.current), []);

  const changeOpen = (next: boolean, fromHover = false) => {
    clearTimeout(hoverTimer.current);
    hoverOnly.current = next && fromHover;
    if (next) setQuery('');
    onOpenChange(next);
  };

  const handlePointerEnter = (event: React.PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    clearTimeout(hoverTimer.current);
    if (!open) hoverTimer.current = setTimeout(() => changeOpen(true, true), 140);
  };

  const handlePointerLeave = (event: React.PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    clearTimeout(hoverTimer.current);
    if (open && hoverOnly.current) hoverTimer.current = setTimeout(() => changeOpen(false), 220);
  };

  if (items.length === 0) return null;

  const selectedIds = getSelectedIds(items, value);
  const allSelected = selectedIds.length === items.length;
  const countLabel = allSelected ? `전체 ${items.length}곳` : `${selectedIds.length}곳 표시`;
  const selectedSites = new Map(items.filter(site => selectedIds.includes(site.id)).map(site => [site.id, site]));
  const featured = [...new Set([...featuredCommunityIds, ...selectedIds])].flatMap(id => {
    const site = selectedSites.get(id);
    return site ? [site] : [];
  }).slice(0, 3);
  const singleHidden = items.length - selectedIds.length === 1
    ? items.find(site => !selectedIds.includes(site.id))
    : undefined;
  const normalizedQuery = query.trim().toLowerCase();
  const matchedSites = items.filter(site => [site.label, site.shortLabel, site.id].some(
    name => name?.toLowerCase().includes(normalizedQuery),
  ));

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant="outline"
          data-community-trigger
          aria-label={`커뮤니티 선택, ${countLabel}`}
          className="gap-1.5 rounded-lg border-transparent bg-muted px-2 text-foreground shadow-none hover:border-border hover:bg-muted data-[state=open]:border-ring/40 sm:px-2.5 [@media(pointer:coarse)]:h-11"
          onPointerEnter={handlePointerEnter}
          onPointerLeave={handlePointerLeave}
          onClick={event => {
            if (!open || !hoverOnly.current) return;
            // Activate a preview in place so opening by click or Enter still works after hover.
            event.preventDefault();
            clearTimeout(hoverTimer.current);
            hoverOnly.current = false;
            if (event.detail === 0) showAllButton.current?.focus({ preventScroll: true });
          }}
        >
          <span aria-hidden="true" className="flex -space-x-1.5">
            {featured.map((site, index) => (
              <span key={site.id} className={index === 2 ? 'hidden min-[1100px]:block' : undefined}>
                <PickerAvatar site={site} stacked />
              </span>
            ))}
          </span>
          <span aria-hidden="true" className="hidden text-[13px] font-semibold min-[360px]:inline">커뮤니티</span>
          <span aria-hidden="true" className="rounded bg-card px-1 text-[11px] font-medium text-muted-foreground tabular-nums">{selectedIds.length}곳</span>
          <ChevronDown aria-hidden="true" className="hidden text-muted-foreground min-[360px]:block" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={10}
        collisionPadding={12}
        aria-labelledby={titleId}
        className="relative z-[51] w-[min(28.25rem,calc(100vw-1.5rem))] rounded-xl border-border bg-card p-2.5 shadow-lg before:absolute before:inset-x-0 before:h-2.5 motion-reduce:animate-none data-[side=bottom]:before:bottom-full data-[side=top]:before:top-full data-[state=closed]:animate-none sm:p-3"
        onPointerEnter={handlePointerEnter}
        onPointerLeave={handlePointerLeave}
        onFocus={() => {
          clearTimeout(hoverTimer.current);
          hoverOnly.current = false;
        }}
        onOpenAutoFocus={event => {
          if (hoverOnly.current) event.preventDefault();
        }}
        onEscapeKeyDown={() => { restoreFocus.current = !hoverOnly.current; }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (restoreFocus.current) triggerRef.current?.focus({ preventScroll: true });
          restoreFocus.current = false;
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 id={titleId} className="text-base leading-tight font-bold">커뮤니티</h2>
            <p role="status" className="mt-0.5 text-xs text-muted-foreground">
              {countLabel}{singleHidden && ` · ${singleHidden.shortLabel ?? singleHidden.label} 숨김`}
            </p>
          </div>
          <Button
            ref={showAllButton}
            type="button"
            variant={allSelected ? 'default' : 'outline'}
            size="sm"
            aria-pressed={allSelected}
            className="h-8 shrink-0 rounded-md px-2 text-xs shadow-none [@media(pointer:coarse)]:h-10"
            onClick={() => !allSelected && onChange(null)}
          >
            전체 보기
          </Button>
        </div>
        <label className="my-2 flex min-h-9 items-center gap-2 rounded-md border border-border bg-muted/40 px-2.5 focus-within:border-ring">
          <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <input
            type="search"
            aria-label="커뮤니티 이름 찾기"
            placeholder="사이트 이름 찾기"
            autoComplete="off"
            value={query}
            onChange={event => setQuery(event.currentTarget.value)}
            className="min-w-0 flex-1 self-stretch bg-transparent text-base outline-hidden placeholder:text-muted-foreground sm:text-sm"
          />
        </label>
        {matchedSites.length ? (
          <div
            role="group"
            aria-label="피드에 표시할 커뮤니티"
            className="grid max-h-[min(19rem,max(6rem,calc(var(--radix-popover-content-available-height)-7rem)))] grid-cols-4 gap-1 overflow-y-auto overscroll-contain p-0.5 sm:grid-cols-5"
          >
            {matchedSites.map(site => {
              const selected = selectedIds.includes(site.id);
              const lastSelected = selected && selectedIds.length === 1;
              return (
                <button
                  type="button"
                  key={site.id}
                  data-community-option={site.id}
                  aria-label={site.label}
                  title={site.label}
                  aria-pressed={selected}
                  aria-disabled={lastSelected || undefined}
                  onClick={() => {
                    if (!lastSelected) onChange(toggleCommunity(items, selectedIds, site.id));
                  }}
                  className={cn(
                    'grid min-h-14 min-w-0 content-center justify-items-center gap-1 rounded-lg border px-0.5 py-1 text-[11px] font-semibold [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
                    selected ? 'border-transparent hover:bg-muted' : 'border-border bg-muted/40 text-muted-foreground hover:bg-muted',
                    lastSelected ? 'cursor-default' : 'cursor-pointer',
                  )}
                >
                  <span aria-hidden="true" className="relative">
                    <PickerAvatar site={site} />
                    {selected && (
                      <span className="absolute -right-0.5 -bottom-0.5 grid size-3.5 place-items-center rounded-full border border-card bg-foreground text-background">
                        <Check className="size-2.5" strokeWidth={2.5} />
                      </span>
                    )}
                  </span>
                  <span aria-hidden="true">{site.shortLabel ?? site.label}{!selected && <span className="font-normal"> 숨김</span>}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <p role="status" className="px-0.5 py-2 text-sm text-muted-foreground">일치하는 사이트가 없어요.</p>
        )}
      </PopoverContent>
    </Popover>
  );
}
