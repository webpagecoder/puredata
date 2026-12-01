'use strict';

import { NodeTreeInterface } from './NodeTreeInterface.ts';
import { Path } from './Path.ts';

const SYM_NODE_TREE = Symbol('NodeTreeMixinClass');

type Constructor<T = any> = new (...args: any[]) => T;

export const NodeTreeMixin = <TChild = unknown, TBase extends Constructor = Constructor>(
    BaseClass: TBase
): (new (...args: ConstructorParameters<TBase>) => InstanceType<TBase> & NodeTreeInterface<TChild>) => {

    return class NodeTreeMixinClass extends BaseClass implements NodeTreeInterface<TChild> {
        /** Parent node; a root node refers to itself. */
        public parent: NodeTreeMixinClass | null;

        public path: Path;

        /** Child nodes and values indexed by key. */
        public children: Record<string, TChild | NodeTreeMixinClass>;

        public constructor(...args: any[]) {
            super(...args);
            this.path = args[0] && args[0].path instanceof Path ? args[0].path : new Path('/');
            this.parent = null;
            this.children = {};
            Object.defineProperty(this, SYM_NODE_TREE, {
                value: true,
                enumerable: false,
                writable: false,
                configurable: false
            });
        }

        public isNodeTree(value: unknown): value is NodeTreeMixinClass {
            if (value == null || (typeof value !== 'object' && typeof value !== 'function')) {
                return false;
            }
            return Object.prototype.hasOwnProperty.call(value, SYM_NODE_TREE);
        }

        /**
         * Adds or replaces a child at the given key.
         *
         * Node children are linked back to this parent.
         *
         * @param key Key under which to store the child.
         * @param node Child node or value to store.
         */
        public setChild(key: string, node: NodeTreeMixinClass | TChild): void {
            if (this.isNodeTree(node)) {
                node.parent = this;
                node.path = this.path.addSegment(key);
            }
            this.children[key] = node;
        }

        /**
         * Removes a child and resets its parent link when it is a node.
         *
         * @param key Key of the child to remove.
         */
        public removeChild(key: string) {
            const child = this.children[key];
            if (this.isNodeTree(child)) {
                child.parent = child;
                child.path = new Path('/');
            }
            delete this.children[key];
        }

        /**
         * Resolves an absolute or relative path from this node.
         *
         * @param path Path string or parsed path to resolve.
         * @returns The resolved node or value, or `null` if the path cannot be resolved.
         */
        public resolvePath(path: Path | string): NodeTreeMixinClass | TChild | null {
            path = new Path(path);
            if (path.isSelf) {
                return this;
            }

            let node: NodeTreeMixinClass | TChild;

            // Determine starting point based on abs/relative positioning
            if (path.isAbsolute) {
                node = this.root;
            }
            else {
                let current: NodeTreeMixinClass = this;
                let i = path.upCount;
                while (i > 0) {
                    if (!current.parent) {
                        return null;
                    }
                    current = current.parent;
                    --i;
                }
                node = current;
            }

            const { keys } = path;
            if (!node || keys.length === 0) {
                return null;
            }

            // Dive into path keys
            for (let i = 0, max = keys.length - 1; i < max; ++i) {
                node = (node as NodeTreeMixinClass).children[keys[i]];
                if (!node || !this.isNodeTree(node)) {
                    return null;
                }
            };

            return (node as NodeTreeMixinClass).children[keys[keys.length - 1]] || null;
        }

        /** Gets the root node of this tree. */
        public get root(): NodeTreeMixinClass {
            let node: NodeTreeMixinClass = this;
            while (node.parent != null) {
                node = node.parent;
            }
            return node;
        }

    } as TBase & NodeTreeInterface<TChild>;


};

