'use strict';

import { DependencyGraph } from '../../../graph/DependencyGraph.ts';
import { Node } from '../../../node/Node.ts';
import { Path } from '../../../Path.ts';
import { ValueTracker } from '../../../tracker/ValueTracker.ts';
import { Processor, ProcessorCtorParams, State } from '../../Processor.ts';
import { SchemaChain } from '../SchemaChain.ts';
import { SchemaProcessor } from '../SchemaProcessor.ts';
import { PointerField } from './PointerField.ts';

export type PointerProcessorCtorParams = ProcessorCtorParams<PointerField> & {
    absolutePath: Path;
    parent: Node<Processor>;
    processorPointerGraph: DependencyGraph;
}

// /** Compilation context containing the pointer's absolute schema path. */
// export type PointerProcessorCompilationContext = ProcessorCompilationContext & {
//     absolutePath: Path;
// }

class BoundPointerProcessor extends Processor<PointerField> {
    override process(tracker: ValueTracker, state: State): void { }
}

/** Resolves field pointers and processes recursive schema nesting. */
class PointerProcessor extends BoundPointerProcessor {

    private _absolutePath: Path;
    private _parent: Node<Processor>;
    private _processorPointer: Processor | null;

    /** Creates a pointer processor for a pointer field. */
    public constructor(args: PointerProcessorCtorParams) {
        super(args);
        const {
            absolutePath = new Path('/'),
            parent
        } = args

        this._absolutePath = absolutePath
        this._parent = parent;
        this._processorPointer = null;
        const { fieldPath } = this.field.config;
        const resolvedPath = absolutePath.parent().move(fieldPath);

        if (fieldPath.isSelf || resolvedPath.equals(this._absolutePath)) {
            throw new Error('At key ' + this._absolutePath + ' - a field reference cannot point to itself');
        }
    }

    private resolveProcessor(allowNested = false) {

        let fieldPath = this.field.config.fieldPath;
        const absolutePath = this._absolutePath.toNormalizedString();

        let referencedNode: Processor = this;
        while (referencedNode instanceof PointerProcessor) {
            fieldPath = referencedNode.field.config.fieldPath;
            if (
                !allowNested &&
                absolutePath.startsWith(referencedNode._absolutePath.parent().move(fieldPath).toNormalizedString())
            ) {
                throw new Error(
                    'At key ' +
                    this._absolutePath +
                    ' - the following field reference creates a circular dependency: ' +
                    fieldPath
                );
            }
            referencedNode = referencedNode._parent.resolvePath(fieldPath) as Processor;
        }

        if (!(referencedNode instanceof Processor)) {
            throw new Error(
                'At key ' +
                this._absolutePath +
                ' - unable to resolve referenced field path: ' +
                fieldPath
            );
        }

        return referencedNode;
    }

    /**
     * Resolves the pointer target during schema compilation.
     *
     * @param context Compilation context with this field's absolute path.
     * @returns This processor for recursive nesting, or the resolved target processor.
     * @throws {@link Error} If the target path is invalid or cannot be resolved.
     */
    public override compile(): Processor {
        return this.resolveProcessor();
    }

    public override process(tracker: ValueTracker, state: State): void {
        this._processorPointer!.process(tracker, state);
    }

}

export { PointerProcessor };

