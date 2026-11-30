'use strict';

import { Path } from './Path.ts';
import { NodeTreeMixin } from './NodeTreeMixin.ts';
import { NodeTreeInterface } from './NodeTreeInterface.ts';

const NodeTreeBase = NodeTreeMixin(Object);

export class NodeTree<T = unknown> extends NodeTreeBase implements NodeTreeInterface<T> {

    declare parent: NodeTree<T> | null;
    declare path: Path;
    declare children: Record<string, T | NodeTree<T>>;
    declare setChild: (key: string, node: NodeTree<T> | T) => void;
    declare removeChild: (key: string) => void;
    declare resolvePath: (path: Path | string) => NodeTree<T> | T | null;

    public override get root(): NodeTree<T> {
        return super.root as NodeTree<T>;
    }
}


