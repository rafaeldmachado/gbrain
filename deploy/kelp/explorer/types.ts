export interface ExplorerNode {
  id: string;
  sourceId: string;
  slug: string;
  path: string;
  title: string;
  type: string;
  preview: string;
  updatedAt: string;
}
export interface ExplorerLink {
  id: string;
  source: string;
  target: string;
  type: string;
  context: string;
}
export interface ExplorerCatalog {
  nodes: ExplorerNode[];
  links: ExplorerLink[];
  sources: { id: string; name: string }[];
  csrf: string;
  truncated: boolean;
}
export interface ExplorerDocument {
  sourceId: string;
  slug: string;
  title: string;
  revision: string;
  content: string;
}
export interface SaveReceipt {
  state: string;
  requestId: string;
  error?: string;
  code?: string;
}
