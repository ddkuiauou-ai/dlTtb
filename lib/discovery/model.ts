// Private ranking inputs. Only mapped card fields cross the server boundary.
export type Post = {
  id: string; site: string; name: string; title: string; url: string | null; time: number;
  board: string; number: string; body: string; ocr: string[];
  labels: string[]; flags: string[] | null; decision: number | null; playful: boolean;
  legacy: string | null; imageCount: number; videos: string[]; youtube: string[];
  files: string[]; keywords?: string[]; cooling?: boolean;
  pictures?: Picture[];
  tracks?: string[];
};
export type Picture = { hash: string; bands?: string[]; pixels?: number[] };
export type Visit = {
  id: string; at: number; comments: number | null; likes: number | null;
  commentMedian: number | null; likeMedian: number | null;
};
export type Corpus = { end: number; posts: Post[]; visits: Visit[]; photoCandidates?: string[][] };
