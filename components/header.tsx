import { getSites } from "@/lib/queries";
import { getCommunityIconUrl, getCommunityName } from "@/lib/community-sites";
import { HeaderClient } from "./header-client";

export async function Header({ refreshOnPull = false }: { refreshOnPull?: boolean }) {
  const sites = await getSites();
  const names = new Map<string, string>();
  for (const { id, name } of sites) {
    const label = name?.trim();
    if (!names.has(id)) names.set(id, '');
    if (label && label.toLowerCase() !== id.toLowerCase() && !names.get(id)) names.set(id, label);
  }
  const communities = Array.from(names, ([id, name]) => ({
    id,
    label: getCommunityName(id, name),
    iconUrl: getCommunityIconUrl(id),
  }));

  return <HeaderClient communities={communities} refreshOnPull={refreshOnPull} />;
}

