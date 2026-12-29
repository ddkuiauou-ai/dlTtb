// Public fields of a local comparison. Keep model inputs, version keys and the
// full eligible set on the server. Times are absolute epoch milliseconds.
export type Source = {
  id: string;
  site: string;
  name: string;
  title: string;
  url: string | null;
  time: number;
  comments: number | null;
  likes: number | null;
};

export type Story = Source & {
  image: string | null;
  categories: string[];
  sources: Source[];
  label: string;
  reason: string;
};

export type Block = {
  key: "rising" | "spotlight" | "today" | "week" | "fresh" | "lead" | "spread" | "fun" | "returning";
  title: string;
  note: string;
  stories: Story[];
};

export type Snapshot = {
  end: number;
  previous: Block[];
  current: Block[];
};

export type Article = {
  text: string;
  media: { type: "image" | "video"; url: string }[];
};

export const minute = 60_000;

export function withinHours(story: Story, end: number, hours: number) {
  return !hours || (story.time <= end && end - story.time <= hours * 60 * minute);
}

export function isRead(story: Story, read: ReadonlySet<string>) {
  return read.has(story.id) || story.sources.some(s => read.has(s.id));
}
