'use client';

import { useState, useEffect, useCallback, useMemo, useRef, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import MiniSearch from 'minisearch';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem } from '@/components/ui/command';
import { File, Search } from 'lucide-react';
import { cn } from '@/lib/utils';

import { rememberIssueVisit, useDiscoveryPreview, usePublishedIssues } from "@/context/home-post-links";
import { searchFields, searchDocuments, searchHint, resultHref, type SearchDocument } from "@/lib/search-documents";

type IndexState =
  | { status: 'idle' | 'loading' | 'error' }
  | { status: 'ready'; index: MiniSearch<SearchDocument> };

function subscribeToPlatform() {
  return () => {};
}

interface SearchBarProps {
  compact?: boolean;
  home?: boolean;
  onOpenRequest?: (method: 'shortcut' | 'click') => HTMLElement | null | undefined;
}

export function SearchBar({ compact = false, home = false, onOpenRequest }: SearchBarProps) {
  const router = useRouter();
  const preview = useDiscoveryPreview();
  const issues = usePublishedIssues();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [indexState, setIndexState] = useState<IndexState>({ status: 'idle' });
  const indexRequest = useRef<Promise<void> | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const appleKeyboard = useSyncExternalStore(
    subscribeToPlatform,
    () => /Mac|iPhone|iPad/.test(navigator.platform),
    () => false,
  );

  const loadIndex = useCallback(() => {
    if (indexRequest.current) return;
    setIndexState({ status: 'loading' });
    indexRequest.current = fetch(preview ? '/api/discovery/search-index.json' : '/data/search-index.json')
      .then(response => {
        if (!response.ok) throw new Error(`Search index returned ${response.status}`);
        return response.text();
      })
      .then(data => {
        const index = MiniSearch.loadJSON<SearchDocument>(data, searchFields);
        setIndexState({ status: 'ready', index });
      })
      .catch(error => {
        indexRequest.current = null;
        setIndexState({ status: 'error' });
        console.error('Failed to load search index:', error);
      });
  }, [preview]);

  const showSearch = useCallback((method: 'shortcut' | 'click') => {
    restoreFocus.current = onOpenRequest?.(method) ?? trigger.current;
    loadIndex();
    setOpen(true);
  }, [loadIndex, onOpenRequest]);

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented || event.repeat || event.isComposing || event.key.toLowerCase() !== 'k' ||
        !(event.metaKey || event.ctrlKey) || !trigger.current?.getClientRects().length
      ) return;
      event.preventDefault();
      if (!open) showSearch('shortcut');
      else setOpen(false);
    };
    document.addEventListener('keydown', onShortcut);
    return () => document.removeEventListener('keydown', onShortcut);
  }, [open, showSearch]);

  const query = search.trim();
  const indexFailed = indexState.status === 'error';
  const indexMessage = indexFailed ? '검색을 불러오지 못했어요.' : indexState.status === 'loading' ? '검색 준비 중' : '';
  const results = useMemo(() => {
    if (query.length < 2 || indexState.status !== 'ready') return [];
    return searchDocuments(indexState.index, query).slice(0, 40);
  }, [indexState, query]);

  return (
    <>
      <Button
        ref={trigger}
        type="button"
        variant="outline"
        className={cn(
          home
            ? 'size-10 shrink-0 gap-1.5 rounded-lg border-border bg-card px-2 text-[13px] font-semibold shadow-none md:w-auto md:px-2.5 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11'
            : 'relative h-9 w-full rounded-[0.5rem] bg-muted text-sm font-normal text-muted-foreground shadow-none',
          !home && (compact ? 'justify-center px-0' : 'justify-start px-3 lg:pr-14'),
        )}
        aria-label="게시물 검색"
        aria-keyshortcuts="Meta+K Control+K"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => showSearch('click')}
      >
        <Search aria-hidden="true" />
        {home ? (
          <>
            <span className="hidden md:inline">게시물 검색</span>
            <kbd aria-hidden="true" className="hidden rounded-sm border border-border px-1 text-[10px] font-medium text-muted-foreground min-[1100px]:inline">
              {appleKeyboard ? '⌘ K' : 'Ctrl K'}
            </kbd>
          </>
        ) : !compact && (
          <>
            <span className="hidden lg:inline-flex">게시물 검색...</span>
            <span className="inline-flex lg:hidden">검색...</span>
            <kbd aria-hidden="true" className="pointer-events-none absolute right-2 hidden h-5 select-none items-center rounded border bg-background px-1 font-sans text-[10px] font-medium lg:flex">
              {appleKeyboard ? '⌘ K' : 'Ctrl K'}
            </kbd>
          </>
        )}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          animation="fade"
          closeLabel="닫기"
          data-post-search-dialog
          className="z-[52] w-[calc(100%-1.5rem)] max-w-[30rem] gap-0 overflow-hidden rounded-xl bg-popover p-0 [&>button:last-child]:top-1.5 [&>button:last-child]:right-2 [&>button:last-child]:grid [&>button:last-child]:size-9 [&>button:last-child]:place-items-center"
          onOpenAutoFocus={event => {
            event.preventDefault();
            input.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            const target = restoreFocus.current;
            (target?.getClientRects().length ? target : trigger.current)?.focus({ preventScroll: true });
          }}
        >
          <DialogTitle className="px-4 pt-4 pb-3 text-base font-bold">게시물 검색</DialogTitle>
          <Command label="게시물 검색어" shouldFilter={false} vimBindings={false} className="rounded-none">
            <CommandInput
              ref={input}
              aria-label="게시물 검색어"
              placeholder="제목이나 키워드를 입력하세요"
              value={search}
              onValueChange={setSearch}
              className="text-base sm:text-sm"
            />
            <div className="flex min-h-8 items-center justify-between gap-2 px-4 py-1 text-xs text-muted-foreground">
              <DialogDescription className={cn('text-xs', indexFailed && 'sr-only')}>
                {searchHint(query).hint || "전체 커뮤니티에서 검색"}
              </DialogDescription>
              <span role="status">{indexMessage}</span>
              {indexFailed && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-6 shrink-0 px-2 text-xs"
                  onKeyDown={event => {
                    if (event.key === 'Enter') event.stopPropagation();
                  }}
                  onClick={() => {
                    loadIndex();
                    input.current?.focus({ preventScroll: true });
                  }}
                >
                  다시 시도
                </Button>
              )}
            </div>
            <CommandList className="max-h-[min(19rem,45dvh)] overscroll-contain">
              {indexState.status === 'ready' && query.length >= 2 && <CommandEmpty>일치하는 게시물이 없어요.</CommandEmpty>}
              {results.length > 0 && (
                <CommandGroup aria-label="게시물 검색 결과" className="p-2">
                  {results.map(({ id, title, image, url, categories }) => (
                    <CommandItem
                      key={id}
                      value={id}
                      onSelect={() => {
                        setOpen(false);
                        const href = resultHref({ id, url }, issues);
                        if (href?.startsWith("/issues/")) {
                          rememberIssueVisit(href);
                          router.push(href);
                        }
                        else if (href) window.location.assign(href);
                      }}
                      className="min-h-10 cursor-pointer"
                    >
                      {image ? (
                        <img src={image} alt="" className="size-8 shrink-0 rounded object-cover" />
                      ) : (
                        <File aria-hidden="true" className="mx-2.5 text-muted-foreground" />
                      )}
                      <span className="min-w-0 wrap-anywhere">{title}</span>
                      {categories?.[0] && <span className="ml-auto shrink-0 text-xs text-muted-foreground">{categories[0]}</span>}
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </DialogContent>
      </Dialog>
    </>
  );
}
