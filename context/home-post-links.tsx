"use client";

import { createContext, useContext, type PropsWithChildren } from "react";
import { useAuth } from "@clerk/react";

// Category cards share the renderer, but only the home feed changes with auth.
const PreferOriginal = createContext(false);

function ClerkHomePostLinks({ children }: PropsWithChildren) {
  const { isSignedIn } = useAuth();
  return <PreferOriginal value={!isSignedIn}>{children}</PreferOriginal>;
}

export function HomePostLinks({ children }: PropsWithChildren) {
  // ClientClerkProvider omits Clerk entirely when the public key is absent.
  return process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
    ? <ClerkHomePostLinks>{children}</ClerkHomePostLinks>
    : <PreferOriginal value={true}>{children}</PreferOriginal>;
}

export function usePreferOriginal() {
  return useContext(PreferOriginal);
}
