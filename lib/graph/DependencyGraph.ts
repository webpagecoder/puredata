'use strict';

import { GraphNode, NodeCallback } from './GraphNode.ts';

/** Data supplied to callbacks during a dependency execution. */
export type DependencyGraphContext = Record<string, unknown>;

/** Manages a dependency graph and executes its nodes in dependency order. */
class DependencyGraph {

    /** Nodes indexed by key. */
    private _nodes: Map<unknown, GraphNode>;

    /** Nodes that have no parent dependencies. */
    private _roots: Set<GraphNode>;

    /** Cached traversal order, invalidated when the graph changes. */
    private _cachedExecutionOrder: Set<GraphNode> | null;

    /** Creates an empty dependency graph. */
    constructor() {
        this._nodes = new Map<unknown, GraphNode>();
        this._roots = new Set<GraphNode>();
        this._cachedExecutionOrder = null;
    }

    /**
     * Creates and registers a root node.
     *
     * @param key Unique key for the node.
     * @param callback Callback invoked when the node executes.
     * @returns The newly created node.
     * @throws {@link Error} If the key is already registered.
     */
    public createNode(key: unknown, callback?: NodeCallback): GraphNode {
        const { _nodes: nodes, _roots: roots } = this;
        if (nodes.has(key)) {
            throw new Error('Cannot create node - the key already exists');
        }
        const node = new GraphNode(key, this, callback);
        nodes.set(key, node);
        roots.add(node);
        this._cachedExecutionOrder = null;
        return node;
    }

    /** 
     * Gets a node by key, returning null if it doesn't exist.
     *
     * @param key Unique key for the node.
     * @returns The existing node or null if it doesn't exist.
     */
    public getNode(key: unknown): GraphNode | null {
        const { _nodes: nodes } = this;
        return nodes.get(key) || null;
    }

    /**
     * Gets a node by key, creating it if it doesn't exist.
     *
     * @param key Unique key for the node.
     * @returns The existing or newly created node.
     */
    public getOrCreateNode(key: unknown): GraphNode {
        const { _nodes: nodes } = this;
        let node = nodes.get(key);
        if (!node) {
            node = this.createNode(key);
        }
        return node;
    }

    /**
     * Links a publisher node to a subscriber node.
     *
     * @param parent Node that must execute before the subscriber.
     * @param child Dependent node to link.
     * @throws {@link Error} If the link would create a cycle.
     */
    public addDependency(parent: GraphNode, child: GraphNode): void {
        if (parent === child) {
            throw new Error(`Cannot link node to itself: ${parent.key}`);
        }
        if (parent.graph !== this || child.graph !== this) {
            throw new Error('Nodes must belong to the same parent graph');
        }

        parent.children.add(child);
        this._roots.delete(child);
        this._cachedExecutionOrder = null;
    }

    public checkForCycles(): boolean {
        const visited = new Set<GraphNode>();
        const stack = new Set<GraphNode>();
        for (const [, node] of this._nodes) {
            if (!visited.has(node)) {
                if (this._hasCycle(node, visited, stack)) {
                    return true;
                }
            }
        }
        return false;
    }

    private _hasCycle(node: GraphNode, visited: Set<GraphNode>, stack: Set<GraphNode>): boolean {
        visited.add(node);
        stack.add(node);
        for (const child of node.children) {
            if (!visited.has(child)) {
                if (this._hasCycle(child, visited, stack)) {
                    return true;
                }
            } 
            else if (stack.has(child)) {
                return true;
            }
        }
        stack.delete(node);
        return false;
    }

    public clone(): DependencyGraph {
        const clone = new DependencyGraph();
        for (const [key, node] of this._nodes) {
            const clonedNode = clone.createNode(key, node.callback);
            for (const child of node.children) {
                const clonedChild = clone.getOrCreateNode(child.key);
                clone.addDependency(clonedNode, clonedChild);
            }
        }
        return clone;
    }

    /**
     * Executes every node in dependency order.
     *
     * @param context Data passed to each node callback.
     * @returns True if all nodes executed successfully, false otherwise.
     */
    public execute(context: DependencyGraphContext = {}): boolean {

        if (!this._cachedExecutionOrder) {
            if (this.checkForCycles()) {
                throw new Error('Cannot execute graph - it contains cycles');
            }

            // Kahn's algorithm: a node runs once all of its publishers have run.
            const pending = new Map<GraphNode, number>();
            for (const node of this._nodes.values()) {
                for (const child of node.children) {
                    pending.set(child, (pending.get(child) || 0) + 1);
                }
            }

            const executionOrder = new Set<GraphNode>();
            const queue: GraphNode[] = [...this._roots];
            for (let i = 0; i < queue.length; i++) {
                const node = queue[i];
                executionOrder.add(node);
                for (const child of node.children) {
                    const remaining = (pending.get(child) as number) - 1;
                    pending.set(child, remaining);
                    if (remaining === 0) {
                        queue.push(child);
                    }
                }
            }
            this._cachedExecutionOrder = executionOrder;
        }

        for (const node of this._cachedExecutionOrder) {
            if (!node.callback(context)) {
                return false;
            }
        }
        return true;
    }
}

export { DependencyGraph };
