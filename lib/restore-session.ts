// is/lib/restore-session.ts
type RestoreRead = {
    should: boolean;
    anchorPostId: string | null;
    anchorPage: number | null;
    sourceUrl: string | null;
    viewport: { anchorTop: number; scrollY: number; restoreFocus: boolean } | null;
};

const K = (base: string, key: string) => `${key}-${base}/latest`;

export function markNavigateToPost(
    storageKey: string,
    opts: { anchorPostId: string; anchorPage?: number; sourceUrl?: string; anchorTop?: number; restoreFocus?: boolean }
) {
    try {
        sessionStorage.setItem("lastSectionKey/latest", storageKey);
        sessionStorage.setItem(K(storageKey, "returnFromPost"), "1");
        sessionStorage.setItem(K(storageKey, "anchorPostId"), opts.anchorPostId);
        if (opts.anchorPage != null) {
            sessionStorage.setItem(K(storageKey, "anchorPage"), String(opts.anchorPage));
        }
        if (opts.sourceUrl) {
            sessionStorage.setItem(K(storageKey, "sourceUrl"), opts.sourceUrl);
        }
        const viewportKey = K(storageKey, "viewport");
        if (typeof opts.anchorTop === 'number' && Number.isFinite(opts.anchorTop)) {
            sessionStorage.setItem(viewportKey, JSON.stringify({
                anchorTop: opts.anchorTop,
                scrollY: window.scrollY,
                restoreFocus: opts.restoreFocus === true,
            }));
        } else {
            sessionStorage.removeItem(viewportKey);
        }
    } catch { }
}

export function prepareReturnFromDetail(storageKey: string, postId: string) {
    try {
        sessionStorage.setItem(K(storageKey, "returnFromPost"), "1");
        sessionStorage.setItem(K(storageKey, "anchorPostId"), postId);
    } catch { }
}

function readRestoreState(storageKey: string, clear: boolean): RestoreRead {
    try {
        const should = sessionStorage.getItem(K(storageKey, "returnFromPost")) === "1";
        const anchorPostId = sessionStorage.getItem(K(storageKey, "anchorPostId"));
        const anchorPageStr = sessionStorage.getItem(K(storageKey, "anchorPage"));
        const sourceUrl = sessionStorage.getItem(K(storageKey, "sourceUrl"));
        const rawViewport = sessionStorage.getItem(K(storageKey, "viewport"));
        if (clear) {
            for (const key of ["returnFromPost", "anchorPostId", "anchorPage", "sourceUrl", "viewport"]) {
                sessionStorage.removeItem(K(storageKey, key));
            }
        }
        let viewport: RestoreRead["viewport"] = null;
        if (rawViewport) {
            try {
                const parsed = JSON.parse(rawViewport) as Partial<NonNullable<RestoreRead["viewport"]>> | null;
                if (parsed && typeof parsed.anchorTop === 'number' && Number.isFinite(parsed.anchorTop) && typeof parsed.scrollY === 'number' && Number.isFinite(parsed.scrollY)) {
                    viewport = { anchorTop: parsed.anchorTop, scrollY: parsed.scrollY, restoreFocus: parsed.restoreFocus === true };
                }
            } catch { /* Older or invalid viewport data can use the standard anchor. */ }
        }
        return {
            should,
            anchorPostId: anchorPostId || null,
            anchorPage: anchorPageStr ? parseInt(anchorPageStr, 10) : null,
            sourceUrl: sourceUrl || null,
            viewport,
        };
    } catch {
        return { should: false, anchorPostId: null, anchorPage: null, sourceUrl: null, viewport: null };
    }
}

export function readRestore(storageKey: string): RestoreRead {
    return readRestoreState(storageKey, false);
}

export function readAndClearRestore(storageKey: string): RestoreRead {
    return readRestoreState(storageKey, true);
}
