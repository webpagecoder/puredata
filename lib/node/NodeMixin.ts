'use strict';

import { Node } from './Node.ts';
import { NodeInterface, IS_NODE } from './NodeInterface.ts';
import { Path } from '../Path.ts';

type Constructor<T = any> = new (...args: any[]) => T;

export const NodeMixin = <T = unknown, TBase extends Constructor = Constructor>(BaseClass: TBase):

    (new (...args: ConstructorParameters<TBase>) => InstanceType<TBase> & NodeInterface<T>) => {

    return class extends BaseClass implements NodeInterface<T> {
        /** Child nodes and values indexed by key. */
        public children: Record<string, NodeInterface<T>>;

        public innerData: T | null;
        /** Parent node; a root node refers to itself. */
        public parent: NodeInterface<T> | null;

        public key: string | null = null;

        public constructor(...args: any[]) {
            super(...args);
            this.innerData = args[0] && args[0].innerData ? args[0].innerData : null;
            this.key = null;
            this.parent = null;
            this.children = {};
            (this as any)[IS_NODE] = true;
        }

        public get isLeaf(): boolean {
            return Object.keys(this.children).length === 0;
        }

        /** Gets the root node of this tree. */
        public get root(): NodeInterface<T> {
            let node = this as NodeInterface<T>;
            while (node.parent != null) {
                node = node.parent;
            }
            return node;
        }

        /**
         * Removes a child and resets its parent link when it is a node.
         *
         * @param key Key of the child to remove.
         */
        public removeChild(key: string) {
            const child = this.children[key];
            if (child) {
                child.parent = null;
                child.key = null;
            }
            delete this.children[key];
        }

        /**
         * Resolves an absolute or relative path from this node.
         *
         * @param path Path string or parsed path to resolve.
         * @returns The resolved node or value, or `null` if the path cannot be resolved.
         */
        public resolvePath(path: Path | string): NodeInterface<T> | null {
            path = new Path(path);
            if (path.isSelf) {
                return this;
            }

            let node = path.isAbsolute ? this.root : this;

            let i = path.upCount;
            while (i > 0) {
                if (!node.parent) {
                    return null;
                }
                node = node.parent;
                --i;
            }

            if (!node) {
                return null;
            }

            const { keys } = path;
            if (keys.length === 0) {
                return node;
            }

            // Dive into path keys
            for (let i = 0, max = keys.length - 1; i < max; ++i) {
                node = node.children[keys[i]];
                if (!node) {
                    return null;
                }
            };

            return node.children[keys[keys.length - 1]] || null;
        }

        /**
         * Adds or replaces a child at the given key.
         *
         * Node children are linked back to this parent.
         *
         * @param key Key under which to store the child.
         * @param data Child node or value to store.
         */
        public setChild(key: string, data: NodeInterface<T> | T): NodeInterface<T> {
            const finalNode = (data as any)[IS_NODE] === true
                ? data as NodeInterface<T>
                : new Node<T>({ innerData: data });
            finalNode.parent = this;
            finalNode.key = key;
            this.children[key] = finalNode;
            return finalNode;
        }

        /**
         * Gets the path of this node.
         */
        public get path() {
            let pathKeys = [this.key];
            let node = this.parent;
            while (node) {
                pathKeys.push(node.key);
                node = node.parent;
            }
            return new Path('/' + pathKeys.reverse().join('/') + '/');
        }
    }
    // as TBase & NodeInterface<T>;

};

