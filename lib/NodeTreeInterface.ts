'use strict';

import { Path } from './Path.ts';

export interface NodeTreeInterface<TChild = unknown> {
    parent: NodeTreeInterface<TChild> | null;
    path: Path;
    children: Record<string, TChild | NodeTreeInterface<TChild>>;
    setChild(key: string, node: NodeTreeInterface<TChild> | TChild): void;
    removeChild(key: string): void;
    resolvePath(path: Path | string): NodeTreeInterface<TChild> | TChild | null;
    readonly root: NodeTreeInterface<TChild>;
}





