const communitySites = new Map<string, { name: string; shortName?: string; iconUrl?: string }>([
  // Source: https://icons.duckduckgo.com/ip3/www.82cook.com.ico
  ['82cook', { name: '82쿡', iconUrl: '/community-icons/82cook.ico' }],
  ['arca', { name: '아카라이브', iconUrl: 'https://arca.live/static/favicon.svg' }],
  ['bobae', { name: '보배드림', iconUrl: 'https://image.bobaedream.co.kr/renew2017/assets/images/favicon.ico' }],
  ['clien', { name: '클리앙', iconUrl: 'https://www.clien.net/service/image/favicon.ico' }],
  // Source: https://damoang.net/favicon.ico
  ['damoang', { name: '다모앙', iconUrl: '/community-icons/damoang.ico' }],
  ['dogdrip', { name: '개드립', iconUrl: 'https://www.dogdrip.net/files/attach/xeicon/favicon.ico?t=1633793523' }],
  // Source: https://etoland.co.kr/favicon.ico (24–64px frames)
  ['etoland', { name: '이토랜드', iconUrl: '/community-icons/etoland.ico' }],
  ['fmkorea', { name: '에펨코리아', iconUrl: 'https://www.fmkorea.com/favicon.ico' }],
  ['gasengi', { name: '가생이닷컴', iconUrl: 'https://www.gasengi.com/favicon.ico' }],
  ['humoruniv', { name: '웃긴대학', iconUrl: 'https://web.humoruniv.com/images/favicon.png' }],
  ['instiz', { name: '인스티즈', iconUrl: 'https://www.instiz.net/favicon.ico?231205' }],
  ['inven', { name: '인벤', iconUrl: 'https://static.inven.co.kr/image_2011/favicon_48x48.png' }],
  // Source: https://mlbpark.donga.com/favicon.ico
  ['mlbpark', { name: 'MLB파크', shortName: '엠팍', iconUrl: '/community-icons/mlbpark.ico' }],
  ['ppomppu', { name: '뽐뿌', iconUrl: 'https://www.ppomppu.co.kr/favicon.ico' }],
  ['ruliweb', { name: '루리웹', iconUrl: 'https://img.ruliweb.com/img/2016/icon/ruliweb_icon_144_144.png' }],
  ['slrclub', { name: 'SLR클럽', iconUrl: 'https://www.slrclub.com/favicon.ico' }],
  ['theqoo', { name: '더쿠', iconUrl: 'https://theqoo.net/files/attach/xeicon/favicon.ico' }],
  // Source: https://m.todayhumor.co.kr/images/iphone_home.png
  ['todayhumor', { name: '오늘의유머', shortName: '오유', iconUrl: '/community-icons/todayhumor.png' }],
]);

export function getCommunityName(id: string, storedName?: string | null): string {
  const label = storedName?.trim();
  return label && label.toLowerCase() !== id.toLowerCase()
    ? label
    : communitySites.get(id)?.name ?? id;
}

export function getCommunityIconUrl(id: string): string | undefined {
  return communitySites.get(id)?.iconUrl;
}

export function getCommunityShortName(id: string, storedName?: string | null): string | undefined {
  return storedName?.trim() || communitySites.get(id)?.shortName;
}
