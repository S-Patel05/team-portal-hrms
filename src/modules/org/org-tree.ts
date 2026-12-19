/**
 * Pure org-tree builder (ORG-05). CLIENT-SAFE. Employees whose manager is missing,
 * inactive or part of a reporting loop become roots, so the chart never drops a person
 * or recurses forever.
 */
export interface OrgNodeInput {
  id: string;
  name: string;
  designation: string;
  department: string;
  timezone: string;
  managerId: string | null;
  photoUrl: string | null;
  primaryTeam: string | null;
}

export interface OrgNode extends Omit<OrgNodeInput, "managerId"> {
  managerId: string | null;
  children: OrgNode[];
  /** Total people below this node (all levels). */
  descendantCount: number;
  depth: number;
}

export function buildOrgTree(inputs: OrgNodeInput[]): { roots: OrgNode[]; total: number; maxDepth: number } {
  const byId = new Map(inputs.map((n) => [n.id, n]));
  // Break loops: walk up from each node; if we revisit a node, cut the edge that closes the loop.
  const parent = new Map<string, string | null>();
  for (const n of inputs) parent.set(n.id, n.managerId && byId.has(n.managerId) && n.managerId !== n.id ? n.managerId : null);
  for (const n of inputs) {
    const seen = new Set<string>([n.id]);
    let cur = parent.get(n.id) ?? null;
    let prev = n.id;
    while (cur) {
      if (seen.has(cur)) {
        parent.set(prev, null);
        break;
      }
      seen.add(cur);
      prev = cur;
      cur = parent.get(cur) ?? null;
    }
  }
  const nodes = new Map<string, OrgNode>(inputs.map((n) => [n.id, { ...n, managerId: parent.get(n.id) ?? null, children: [], descendantCount: 0, depth: 0 }]));
  const roots: OrgNode[] = [];
  for (const n of nodes.values()) {
    if (n.managerId) nodes.get(n.managerId)!.children.push(n);
    else roots.push(n);
  }
  let maxDepth = 0;
  const finish = (node: OrgNode, depth: number): number => {
    node.depth = depth;
    maxDepth = Math.max(maxDepth, depth);
    node.children.sort((a, b) => b.children.length - a.children.length || a.name.localeCompare(b.name));
    node.descendantCount = node.children.reduce((sum, c) => sum + 1 + finish(c, depth + 1), 0);
    return node.descendantCount;
  };
  roots.sort((a, b) => b.children.length - a.children.length || a.name.localeCompare(b.name));
  for (const r of roots) finish(r, 0);
  return { roots, total: inputs.length, maxDepth };
}

/** Ids on the path from a root to `id` (for expanding the chart to a search hit). */
export function pathTo(roots: OrgNode[], id: string): string[] {
  const walk = (node: OrgNode, trail: string[]): string[] | null => {
    const next = [...trail, node.id];
    if (node.id === id) return next;
    for (const c of node.children) {
      const hit = walk(c, next);
      if (hit) return hit;
    }
    return null;
  };
  for (const r of roots) {
    const hit = walk(r, []);
    if (hit) return hit;
  }
  return [];
}
