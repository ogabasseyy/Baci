type Dependencies = (path: string) => readonly string[];
const pathKey = (path: readonly string[]) => JSON.stringify(path);

function traverse(root: string, dependencies: Dependencies) {
  const parents = new Map<string, string | undefined>([[root, undefined]]);
  const incoming = new Map<string, string[]>();
  for (const node of parents.keys()) {
    for (const next of dependencies(node)) {
      const edges = incoming.get(next) ?? [];
      edges.push(node);
      incoming.set(next, edges);
      if (!parents.has(next)) parents.set(next, node);
    }
  }
  return { parents, incoming };
}

function trail(start: string, links: ReadonlyMap<string, string | undefined>) {
  const path: string[] = [];
  for (let node: string | undefined = start; node; node = links.get(node))
    path.push(node);
  return path;
}

export function findJumiaUnreviewedReceiptForks(
  root: string,
  target: string,
  receipts: readonly (readonly string[])[],
  legacyPaths: readonly (readonly string[])[],
  dependencies: Dependencies
): string[][] {
  const cache = new Map<string, readonly string[]>();
  const links = (node: string) => {
    const value = cache.get(node) ?? dependencies(node);
    cache.set(node, value);
    return value;
  };
  const isActual = (path: readonly string[]) =>
    path[0] === root &&
    path.every((node, i) => i === 0 || links(path[i - 1] ?? '').includes(node));
  const approved = receipts.filter(isActual);
  if (!approved.length) return [];

  const rootGraph = traverse(root, (node) =>
    node === target ? [] : links(node)
  );
  const witnesses = new Map<string, string[]>();
  const terminals = new Set(approved.map((path) => path.at(-2) ?? ''));
  for (const terminal of terminals) {
    const reachesTerminal = traverse(
      terminal,
      (node) => rootGraph.incoming.get(node) ?? []
    ).parents;
    const prefixes = new Map<
      string,
      { path: readonly string[]; next: Set<string> }
    >();
    for (const path of [...approved, ...legacyPaths]) {
      if (path.at(-1) !== target || path.at(-2) !== terminal || !isActual(path))
        continue;
      for (let length = 1; length < path.length - 1; length++) {
        const prefix = path.slice(0, length);
        const key = pathKey(prefix);
        const state = prefixes.get(key) ?? {
          path: prefix,
          next: new Set<string>(),
        };
        state.next.add(path[length] ?? '');
        prefixes.set(key, state);
      }
    }
    // Once a branch leaves an exact allowed prefix, state identity is just
    // its module within that fork. The reverse walk marks each branch edge
    // that can reach this terminal, even after separate branches converge.
    for (const { path, next } of prefixes.values()) {
      const fork = path.at(-1) ?? root;
      const blocked = new Set([...path, target]);
      const branch = traverse(fork, (node) =>
        node === terminal
          ? []
          : links(node).filter(
              (child) =>
                reachesTerminal.has(child) &&
                !blocked.has(child) &&
                (node !== fork || !next.has(child))
            )
      );
      if (!branch.parents.has(terminal)) continue;
      const towardTerminal = traverse(
        terminal,
        (node) => branch.incoming.get(node) ?? []
      ).parents;
      for (const [child, parents] of branch.incoming) {
        if (!towardTerminal.has(child)) continue;
        for (const parent of parents) {
          const key = pathKey([parent, child, terminal]);
          if (witnesses.has(key)) continue;
          const witness = [
            ...path.slice(0, -1),
            ...trail(parent, branch.parents).reverse(),
            ...trail(child, towardTerminal),
            target,
          ];
          // The deterministic forward and reverse trails can intersect.
          // Keep the real import walk: dropping it can hide this exact edge
          // even when a different simple path through the edge exists.
          witnesses.set(key, witness);
        }
      }
    }
  }
  return [
    ...new Map(
      [...witnesses.values()].map((path) => [pathKey(path), path])
    ).values(),
  ];
}
