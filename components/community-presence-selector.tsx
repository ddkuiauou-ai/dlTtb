
'use client';

import * as React from 'react';
import { motion, LayoutGroup } from 'motion/react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { AvatarGroup, AvatarGroupTooltip } from '@/components/animate-ui/components/avatar-group';
import { cn } from '@/lib/utils';
import { TooltipProvider } from "@/components/animate-ui/components/tooltip";

// Types and Constants
// =================================================================

export type CommunityItem = {
  id: string;
  label: string;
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

  const effectiveSelectedIds = React.useMemo(() => {
    if (value === null) return items.map(i => i.id);
    const allowed = new Set(items.map(i => i.id));
    return value.filter(id => allowed.has(id));
  }, [value, items]);

  const selected = React.useMemo(() => items.filter(i => effectiveSelectedIds.includes(i.id)), [items, effectiveSelectedIds]);
  const unselected = React.useMemo(() => items.filter(i => !effectiveSelectedIds.includes(i.id)), [items, effectiveSelectedIds]);
  const orderedItems = React.useMemo(() => [...selected, ...unselected], [selected, unselected]);

  // Memoize display-related values
  const dims = React.useMemo(() => size === 'lg' ? { h: 'h-14', s: 'size-14', b: 'border-4' } : size === 'sm' ? { h: 'h-8', s: 'size-8', b: 'border-2' } : { h: 'h-12', s: 'size-12', b: 'border-3' }, [size]);
  const space = React.useMemo(() => overlap === 'tight' ? '-space-x-2' : '-space-x-3', [overlap]);

  // Memoize callback
  const toggle = React.useCallback((id: string, restoreFocus: boolean) => {
    const prev = effectiveSelectedIds;
    const has = prev.includes(id);
    const next = has ? prev.filter((x: string) => x !== id) : [...prev, id];
    if (next.length === 0) return;
    if (restoreFocus) {
      keepOpenForControl.current = true;
      pendingFocus.current = { communityId: id };
    }
    clearTimeout(selectionTimer.current);
    setTogglingGroup(has ? 'selected' : 'unselected');
    const allIds = items.map(i => i.id);
    const allSelected = next.length === allIds.length && allIds.every(x => next.includes(x));
    onChange(allSelected ? null : next);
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
