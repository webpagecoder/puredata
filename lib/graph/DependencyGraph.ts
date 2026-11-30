'use strict';

import { Node, NodeCallback } from './Node.ts';

/** Data supplied to callbacks during a dependency execution. */
export type DependencyGraphContext = Record<string, unknown>;

/** Manages a dependency graph and executes its nodes in dependency order. */
class DependencyGraph {

    /** Nodes indexed by key. */
    private _nodes: Map<unknown, Node>;

    /** Nodes that have no parent dependencies. */
    private _roots: Set<Node>;

    /** Cached traversal order, invalidated when the graph changes. */
    private _cachedExecutionOrder: Set<Node> | null;

    /** Creates an empty dependency graph. */
    constructor() {
        this._nodes = new Map<unknown, Node>();
        this._roots = new Set<Node>();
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
    public createNode(key: unknown, callback?: NodeCallback): Node {
        const { _nodes: nodes, _roots: roots } = this;
        if (nodes.has(key)) {
            throw new Error('Cannot create node - the key already exists');
        }
        const node = new Node(key, callback);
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
    public getNode(key: unknown): Node | null {
        const { _nodes: nodes } = this;
        return nodes.get(key) || null;
    }

    /**
     * Gets a node by key, creating it if it doesn't exist.
     *
     * @param key Unique key for the node.
     * @returns The existing or newly created node.
     */
    public getOrCreateNode(key: unknown): Node {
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
    public addDependency(parent: Node, child: Node): void {
        if (parent === child) {
            throw new Error(`Cannot link node to itself: ${parent.key}`);
        }

        let visited = new Set<Node>();
        let queue: Node[] = [...child.children];
        while (queue.length) {
            const nextQueue: Node[] = [];
            for (const childNode of queue) {
                if (childNode === parent) {
                    throw new Error(`Circular dependency detected: ${parent.key} -> ${child.key}`);
                }
                if (visited.has(childNode)) {
                    continue;
                }
                visited.add(childNode);
                nextQueue.push(...childNode.children);
            }
            queue = nextQueue;
        }

        parent.children.add(child);
        this._roots.delete(child);
        this._cachedExecutionOrder = null;
    }

    /**
     * Executes every node in dependency order.
     *
     * @param context Data passed to each node callback.
     * @returns True if all nodes executed successfully, false otherwise.
     */
    public execute(context: DependencyGraphContext = {}): boolean {

        if (!this._cachedExecutionOrder) {
            // Kahn's algorithm: a node runs once all of its publishers have run.
            const pending = new Map<Node, number>();
            for (const node of this._nodes.values()) {
                for (const child of node.children) {
                    pending.set(child, (pending.get(child) || 0) + 1);
                }
            }

            const executionOrder = new Set<Node>();
            const queue: Node[] = [...this._roots];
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
