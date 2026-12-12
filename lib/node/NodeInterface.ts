'use strict';

import { Path } from '../Path.ts';

export const IS_NODE = Symbol('NodeMixinClass');

export interface NodeInterface<T = unknown> {
    children: Record<string, NodeInterface<T>>;
    innerData: T | null;
    isLeaf: boolean;
    key: string | null;
    parent: NodeInterface<T> | null;
    path: Path;
    root: NodeInterface<T>;
    removeChild(key: string): void;
    resolvePath(path: Path | string): NodeInterface<T> | null;
    setChild(key: string, node: NodeInterface<T> | T): NodeInterface<T>;
}





