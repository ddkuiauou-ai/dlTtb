"use client";

import type { PropsWithChildren } from "react";
import { useRouter } from "next/navigation";
import {
  ClerkProvider as ReactClerkProvider,
} from "@clerk/react";

const publishableKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;

export function ClientClerkProvider({ children }: PropsWithChildren): React.JSX.Element {
  const router = useRouter();

  if (!publishableKey) return <>{children}</>;

  return (
    <ReactClerkProvider
      publishableKey={publishableKey}
      routerPush={(to) => router.push(to)}
      routerReplace={(to) => router.replace(to)}
    >
      {children}
    </ReactClerkProvider>
  );
}
