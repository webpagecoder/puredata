'use strict';

import { DependencyGraph, DependencyGraphContext } from './DependencyGraph.ts';

/** Callback invoked when a pub/sub node is executed. */
export type NodeCallback = (context?: DependencyGraphContext) => boolean;

/** A node in a pub/sub dependency graph. */
class GraphNode {

    /** Key identifying this node within its pub/sub instance. */
    public readonly key: unknown;

    /** Callback invoked when this node executes. */
    public callback: NodeCallback;

    /** Nodes that depend on this node. */
    public readonly children: Set<GraphNode>;

    public readonly graph: DependencyGraph;

    /**
     * Creates a node with a key and optional callback.
     *
     * @param key Identifier for the node.
     * @param callback Function invoked when the node executes.
     */
    public constructor(key: unknown, graph: DependencyGraph, callback: NodeCallback = (_context?: DependencyGraphContext) => true) {
        this.key = key;
        this.callback = callback;
        this.children = new Set<GraphNode>();
        this.graph = graph;
    }

}

export { GraphNode };
