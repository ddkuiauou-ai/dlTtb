import { notFound, redirect } from "next/navigation";
import { getPostRedirectIds, getPostDestination } from "@/lib/queries";
import { currentEdition } from "@/lib/discovery/server";
import { issueHref, publishedIssues } from "@/lib/discovery/edition";

// Preserve previously built entry points without republishing external bodies.
export const dynamicParams = false;
export const revalidate = false;

export async function generateStaticParams() {
  return (await getPostRedirectIds()).map(id => ({ id }));
}

export default async function PostPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const issue = publishedIssues(await currentEdition())[id];
  if (issue) redirect(issueHref(issue));
  const destination = await getPostDestination(id);
  if (!destination) notFound();
  redirect(destination);
}
