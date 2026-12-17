import { getSites } from "@/lib/queries";
import { getCommunityIconUrl, getCommunityName, getCommunityShortName } from "@/lib/community-sites";
import { HeaderClient } from "./header-client";

export async function Header({ refreshOnPull = false, homeControls = false }: { refreshOnPull?: boolean; homeControls?: boolean }) {
  const sites = await getSites();
  const names = new Map<string, string>();
  const shortNames = new Map<string, string>();
  for (const { id, name, shortName } of sites) {
    const label = name?.trim();
    const shortLabel = shortName?.trim();
    if (!names.has(id)) names.set(id, '');
    if (label && label.toLowerCase() !== id.toLowerCase() && !names.get(id)) names.set(id, label);
    if (shortLabel && !shortNames.has(id)) shortNames.set(id, shortLabel);
  }
  const communities = Array.from(names, ([id, name]) => ({
    id,
    label: getCommunityName(id, name),
    shortLabel: getCommunityShortName(id, shortNames.get(id)),
    iconUrl: getCommunityIconUrl(id),
  }));

  return <HeaderClient communities={communities} refreshOnPull={refreshOnPull} homeControls={homeControls} />;
}

