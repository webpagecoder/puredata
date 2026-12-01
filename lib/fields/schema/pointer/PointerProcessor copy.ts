'use strict';

import { DependencyGraph } from '../../../graph/DependencyGraph.ts';
import { Path } from '../../../Path.ts';
import { ValueTracker } from '../../../tracker/ValueTracker.ts';
import { Processor, ProcessorCtorParams, State } from '../../Processor.ts';
import { SchemaProcessor } from '../SchemaProcessor.ts';
import { PointerField } from './PointerField.ts';

export type PointerProcessorCtorParams = ProcessorCtorParams<PointerField> & {
    absolutePath: Path;
    parent: SchemaProcessor;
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

    private _parent: SchemaProcessor;

    /** Referenced schema processor when the pointer represents a recursive nest. */
    private _nestedSchemaProcessor: SchemaProcessor | null;

    /** Creates a pointer processor for a pointer field. */
    public constructor(args: PointerProcessorCtorParams) {
        super(args);
        const { absolutePath, parent, processorPointerGraph, } = args
        
        this._absolutePath = absolutePath
        this._parent = parent;
        this._nestedSchemaProcessor = null;
        // this._processorPointerGraph = processorPointerGraph;

        const { fieldPath } = this.field.config;
        const resolvedPath = absolutePath.parent().move(fieldPath);

        if (fieldPath.isSelf) {
            throw new Error('At key ' + this._absolutePath + ' - a field reference cannot point to itself');
        }

        if (resolvedPath.equals(this._absolutePath)) {
            throw new Error('At key ' + this._absolutePath + ' - a field reference cannot point to itself');
        }

        // Add dependency to the schema graph
        const parentNode = processorPointerGraph.getOrCreateNode(this._absolutePath.toString());
        const childNode = processorPointerGraph.getOrCreateNode(resolvedPath.toString());
        processorPointerGraph.addDependency(parentNode, childNode);
    }

    /**
     * Resolves the pointer target during schema compilation.
     *
     * @param context Compilation context with this field's absolute path.
     * @returns This processor for recursive nesting, or the resolved target processor.
     * @throws {@link Error} If the target path is invalid or cannot be resolved.
     */
    public override compile(context: PointerProcessorCompilationContext): Processor {
        const { absolutePath } = context;
        const { fieldPath } = this.field.config;

        const referencedProcessor = this._parent.resolvePath(fieldPath);
        if (!referencedProcessor) {
            throw new Error('At key ' + absolutePath + ' - unable to resolve referenced field path: ' + fieldPath);
        }
        if (referencedProcessor instanceof PointerProcessor) {
            throw new Error('At key ' + absolutePath + ' - a field reference cannot point to another field reference: ' + fieldPath);
        }

        const resolvedRefPath = absolutePath.parent().move(fieldPath);
        const { separator } = absolutePath.delims;
        const isNest = resolvedRefPath.isRoot
            || (absolutePath.toString() + separator).startsWith(resolvedRefPath.toString() + separator);

        if (isNest) {
            this._nestedSchemaProcessor = referencedProcessor as SchemaProcessor;
            return this;
        }
        else {
            return (referencedProcessor as Processor).field.createProcessor().compile(context);
        }
    }

    // This processor will only be called for a nested schema
    /** Processes a nested schema and enforces configured nesting-depth limits. */
    public override process(tracker: ValueTracker, state: State): void {
        const { nestMinDepth, nestMaxDepth } = this.field.config;
        const value = tracker.value;

        if (value === undefined && nestMinDepth != null && tracker.nestDepth - 1 < nestMinDepth) {
            tracker.nestRoot!.addError('object/nest/tooShallow', { minDepth: nestMinDepth, maxDepth: nestMaxDepth });
        }
        else if (value !== undefined) {
            if (nestMaxDepth != null && tracker.nestDepth > nestMaxDepth) {
                tracker.nestRoot!.addError('object/nest/tooDeep', { minDepth: nestMinDepth, maxDepth: nestMaxDepth });
            }
            else {
                this._nestedSchemaProcessor!.process(tracker, state);
            }
        }
    }
}

export { PointerProcessor };

