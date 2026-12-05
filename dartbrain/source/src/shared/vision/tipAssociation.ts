import { THROW_WINDOW_DART_RADIUS } from './constants';
import type { BoardTip } from './types';

type BoardPosition = Pick<BoardTip, 'x' | 'y'>;

/** One-to-one associations preserve neighbouring darts; a prediction cannot consume two tracks. */
export function matchBoardTips(previous: readonly BoardPosition[], current: readonly BoardPosition[]): Map<number, number> {
  // Min-cost maximum matching, rather than prediction-order matching: the exact old tip must win
  // over a close new neighbour, without losing a valid second assignment in a crowded group.
  interface Edge { to: number; reverse: number; capacity: number; cost: number }
  const sink = previous.length + current.length + 1;
  const graph: Edge[][] = Array.from({ length: sink + 1 }, () => []);
  const connect = (from: number, to: number, cost: number): Edge => {
    const edge = { to, reverse: graph[to].length, capacity: 1, cost };
    graph[from].push(edge);
    graph[to].push({ to: from, reverse: graph[from].length - 1, capacity: 0, cost: -cost });
    return edge;
  };
  previous.forEach((_, old) => connect(0, old + 1, 0));
  current.forEach((_, index) => connect(previous.length + index + 1, sink, 0));
  const possible: { old: number; current: number; edge: Edge }[] = [];
  previous.forEach((old, i) => current.forEach((tip, j) => {
    const distance = Math.hypot(tip.x - old.x, tip.y - old.y);
    if (distance < THROW_WINDOW_DART_RADIUS) possible.push({ old: i, current: j,
      edge: connect(i + 1, previous.length + j + 1, distance) });
  }));
  while (true) {
    const distances = Array<number>(sink + 1).fill(Infinity);
    const paths: { node: number; edge: number }[] = [];
    distances[0] = 0;
    for (let pass = 0; pass <= sink; pass++) {
      let changed = false;
      graph.forEach((edges, node) => edges.forEach((edge, index) => {
        if (edge.capacity && distances[node] + edge.cost < distances[edge.to] - 1e-7) {
          distances[edge.to] = distances[node] + edge.cost;
          paths[edge.to] = { node, edge: index };
          changed = true;
        }
      }));
      if (!changed) break;
    }
    if (!paths[sink]) break;
    for (let node = sink; node !== 0;) {
      const path = paths[node];
      const edge = graph[path.node][path.edge];
      edge.capacity = 0;
      graph[node][edge.reverse].capacity = 1;
      node = path.node;
    }
  }
  return new Map(possible.filter(item => item.edge.capacity === 0).map(item => [item.old, item.current]));
}
