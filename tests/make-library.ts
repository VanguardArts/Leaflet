// Deterministic synthetic library, shaped like a real long-lived one:
// many nested collections, few tags, long tail of sites.
import type { Library, Node } from "../../src/model";

export function makeLibrary(bookmarks: number, folders: number, maxDepth = 10): Library {
  let seed = 42;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const words = "guide rust music violin design server linux recipe history score studio async theory render audio canvas travel paper review engine".split(" ");
  const pick = () => words[Math.floor(rnd() * words.length)];
  const forest: Node[] = [];
  const all: { node: Node; depth: number }[] = [];
  for (let i = 0; i < folders; i++) {
    const node: Node = { id: `f${i}`, type: "folder", title: `${pick()} ${i}`, url: "", addDate: 1_500_000_000 + i, children: [] };
    const parent = i > 30 ? all[Math.floor(rnd() * all.length)] : undefined;
    if (parent && parent.depth < maxDepth) {
      parent.node.children.push(node);
      all.push({ node, depth: parent.depth + 1 });
    } else {
      forest.push(node);
      all.push({ node, depth: 1 });
    }
  }
  for (let i = 0; i < bookmarks; i++) {
    const n: Node = {
      id: `b${i}`,
      type: "bookmark",
      title: `${pick()} ${pick()} ${pick()} ${i}`,
      url: `https://www.site${Math.floor(rnd() ** 3 * 900)}.test/${pick()}/${i}?utm_source=x`,
      addDate: 1_500_000_000 + i * 3000,
      children: [],
    };
    if (rnd() < 0.3) n.tags = [pick(), `${pick()}/${pick()}`];
    if (rnd() < 0.4) n.excerpt = Array.from({ length: 20 }, pick).join(" ");
    all[Math.floor(rnd() * all.length)].node.children.push(n);
  }
  return { forest, trash: [] };
}
