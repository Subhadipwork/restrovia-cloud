type TreeCategory = { id: string; name: string; parent_id?: string | null; sort_order: number };

export type CategoryNode<T> = { category: T; depth: number; parent: T | null };

const byPosOrder = (a: TreeCategory, b: TreeCategory) =>
  a.sort_order - b.sort_order || a.name.localeCompare(b.name);

/** Categories as the POS lists them: each top-level category followed by its sub-categories. */
export function categoryTree<T extends TreeCategory>(categories: T[]): CategoryNode<T>[] {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const children = new Map<string, T[]>();
  const roots: T[] = [];
  for (const c of categories) {
    const parentId = c.parent_id && c.parent_id !== c.id && byId.has(c.parent_id) ? c.parent_id : null;
    if (!parentId) roots.push(c);
    else children.set(parentId, [...(children.get(parentId) ?? []), c]);
  }
  const out: CategoryNode<T>[] = [];
  const seen = new Set<string>();
  const walk = (c: T, depth: number, parent: T | null) => {
    if (seen.has(c.id)) return;
    seen.add(c.id);
    out.push({ category: c, depth, parent });
    for (const child of (children.get(c.id) ?? []).toSorted(byPosOrder)) walk(child, depth + 1, c);
  };
  for (const root of roots.toSorted(byPosOrder)) walk(root, 0, null);
  for (const c of categories) walk(c, 0, null);
  return out;
}

/** The category and every category inside it. */
export function categoryAndChildren(categories: TreeCategory[], id: string): Set<string> {
  const ids = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const c of categories) {
      if (c.parent_id && ids.has(c.parent_id) && !ids.has(c.id)) {
        ids.add(c.id);
        grew = true;
      }
    }
  }
  return ids;
}

/** Option text for a category picker, indented under its parent. */
export const indentedName = (node: CategoryNode<TreeCategory>) =>
  node.depth === 0 ? node.category.name : `${'   '.repeat(node.depth)}↳ ${node.category.name}`;
