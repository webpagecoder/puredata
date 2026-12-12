'use strict';

import { Path } from '../Path.ts';
import { NodeMixin } from './NodeMixin.ts';
import { NodeInterface } from './NodeInterface.ts';

export class Node<T = unknown> extends NodeMixin(Object) implements NodeInterface<T> {
    declare children: Record<string, NodeInterface<T>>;
    declare innerData: T | null;
    declare isLeaf: boolean;
    declare key: string | null;
    declare parent: NodeInterface<T> | null;
    declare path: Path;
    declare root: NodeInterface<T>;
    declare removeChild: (key: string) => void;
    declare resolvePath: (path: Path | string) => NodeInterface<T> | null;
    declare setChild: (key: string, node: NodeInterface<T> | T) => NodeInterface<T>;
}


